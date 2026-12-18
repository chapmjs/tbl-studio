import { supabase, q } from './supabase'

const BUCKET = 'team-uploads'

/** Shrink a photo to at most `max` px on its longest side and re-encode as JPEG (keeps uploads small). */
export async function shrinkImage(file, max = 1600, quality = 0.82) {
  if (file.type === 'image/gif') return file
  let bmp
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { return file }
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, h)
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality))
  return blob || file
}

export async function uploadTeamPhoto(teamId, questionId, file) {
  const blob = await shrinkImage(file)
  const ext = blob.type === 'image/gif' ? 'gif' : 'jpg'
  const path = `${teamId}/${questionId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg' })
  if (error) throw new Error(error.message)
  await q(supabase.from('note_images').insert({ question_id: questionId, team_id: teamId, path }))
  return path
}

export async function deleteTeamPhoto(row) {
  await q(supabase.from('note_images').delete().eq('id', row.id))
  await supabase.storage.from(BUCKET).remove([row.path])
}

/** Temporary view links for private photos: { path: url }. */
export async function photoUrls(paths) {
  if (!paths.length) return {}
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 60 * 60 * 3)
  if (error) throw new Error(error.message)
  return Object.fromEntries((data || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]))
}
