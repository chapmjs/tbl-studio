// Runs schema.sql inside PGlite (in-process Postgres) with small stubs for
// Supabase's auth schema, then plays through an iRAT → tRAT → appeal flow.
// Usage: node supabase/test/run-tests.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

const db = new PGlite();
const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select jsonb_build_object('email', current_setting('test.email', true)) $$;
  create publication supabase_realtime;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated;
  grant select, insert, delete on storage.objects to authenticated;
  grant usage on schema public, auth to authenticated;
  grant execute on function auth.jwt() to authenticated;
  alter default privileges in schema public grant all on tables to authenticated;
  alter default privileges in schema public grant all on sequences to authenticated;
`);
await db.exec(schema);
const migDir = new URL('../migrations/', import.meta.url);
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) await db.exec(readFileSync(new URL(f, migDir), 'utf8'));

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fails++; };
async function as(email, sql, params = []) {
  await db.exec(`reset role; select set_config('test.email', '${email}', false); set role authenticated;`);
  try { return await db.query(sql, params); } finally { await db.exec('reset role'); }
}
async function expectError(email, sql, params, pattern, msg) {
  try { await as(email, sql, params); ok(false, msg + ' (no error)'); }
  catch (e) { ok(pattern.test(e.message), `${msg} → "${e.message}"`); }
}

const I = 'prof@byui.edu';
await db.query(`insert into app_instructors values ($1)`, [I]);

console.log('Setup');
const course = (await as(I, `select create_course('SCM 461','W27') id`)).rows[0].id;
ok(!!course, 'instructor creates course');
await expectError('stu@byui.edu', `select create_course('x','y')`, [], /Only instructors/, 'student cannot create course');

const t1 = (await as(I, `insert into teams(course_id,name) values ($1,'Team 1') returning id`, [course])).rows[0].id;
const t2 = (await as(I, `insert into teams(course_id,name) values ($1,'Team 2') returning id`, [course])).rows[0].id;
const S = ['a@byui.edu', 'b@byui.edu', 'c@byui.edu', 'd@byui.edu'];
await as(I, `insert into enrollments values ($1,$2,'Ann',$3),($1,$4,'Ben',$3),($1,$5,'Cat',$6),($1,$7,'Dan',$6)`,
  [course, S[0], t1, S[1], S[2], t2, S[3]]);

const rat = (await as(I, `insert into assessments(course_id,title,kind) values ($1,'RAT 1','rat') returning id`, [course])).rows[0].id;
const q1 = (await as(I, `insert into questions(assessment_id,position,stem,options) values ($1,1,'Q1',array['a','b','c','d','e']) returning id`, [rat])).rows[0].id;
const q2 = (await as(I, `insert into questions(assessment_id,position,stem,options) values ($1,2,'Q2',array['a','b','c','d']) returning id`, [rat])).rows[0].id;
await as(I, `insert into answer_keys values ($1,2),($2,0)`, [q1, q2]);

console.log('Visibility');
ok((await as(S[0], `select * from assessments`)).rows.length === 0, 'students cannot see draft assessments');
await as(I, `update assessments set status='irat' where id=$1`, [rat]);
ok((await as(S[0], `select * from questions`)).rows.length === 2, 'students see questions once open');
ok((await as(S[0], `select * from answer_keys`)).rows.length === 0, 'students cannot read answer keys');
ok((await as('stranger@byui.edu', `select * from questions`)).rows.length === 0, 'non-enrolled user sees nothing');
ok((await as(S[0], `select * from enrollments`)).rows.length === 2, 'student sees only own team roster');
await expectError(S[0], `insert into team_progress(question_id,team_id) values ($1,$2)`, [q1, t1], /permission|denied|policy/i, 'student cannot write progress directly');

console.log('iRAT');
await expectError(S[0], `select submit_irat($1,$2)`, [rat, { [q1]: [5, 0, 0, 0, 0], [q2]: [1, 1, 1, 0] }], /must total 4/, 'rejects wrong total');
await as(S[0], `select submit_irat($1,$2)`, [rat, { [q1]: [0, 0, 5, 0, 0], [q2]: [4, 0, 0, 0] }]);   // 5 + 4
await as(S[1], `select submit_irat($1,$2)`, [rat, { [q1]: [1, 1, 3, 0, 0], [q2]: [2, 2, 0, 0] }]);   // 3 + 2
await as(S[2], `select submit_irat($1,$2)`, [rat, { [q1]: [5, 0, 0, 0, 0], [q2]: [0, 4, 0, 0] }]);   // 0 + 0
await expectError(S[0], `select submit_irat($1,$2)`, [rat, { [q1]: [0, 0, 5, 0, 0], [q2]: [4, 0, 0, 0] }], /already submitted/, 'cannot resubmit');
await expectError(S[0], `select set_pick($1,2)`, [q1], /not open/, 'team picks blocked during iRAT');

console.log('tRAT');
ok((await as(S[0], `select * from team_irat_spread($1)`, [rat])).rows.length === 0, 'iRAT spread hidden while iRAT is open');
await as(I, `update assessments set status='trat' where id=$1`, [rat]);
{
  const sp = (await as(S[0], `select * from team_irat_spread($1) where question_id=$2`, [rat, q1])).rows;
  const c = sp.find((r) => r.option_index === 2);
  ok(c.points === 8 && c.total === 10, 'team iRAT spread: 8 of 10 points on C for team 1');
  const sp2 = (await as(S[2], `select * from team_irat_spread($1) where question_id=$2`, [rat, q1])).rows;
  ok(sp2.find((r) => r.option_index === 0).points === 5 && sp2[0].total === 5, 'team 2 sees only its own spread');
}
await expectError(S[3], `select submit_irat($1,$2)`, [rat, { [q1]: [0, 0, 5, 0, 0], [q2]: [4, 0, 0, 0] }], /not open/, 'iRAT closed once tRAT opens');
await expectError(S[0], `select set_pick($1,0)`, [q2], /earlier questions/, 'cannot pick on Q2 before Q1 is solved');
await expectError(S[0], `select confirm_team_choice($1,0)`, [q2], /earlier questions/, 'cannot answer Q2 before Q1 is solved');
ok((await as(I, `select * from team_progress where question_id=$1`, [q2])).rows.length === 0, 'blocked attempt left no trace');
await as(S[0], `select set_pick($1,1)`, [q1]);
ok((await as(S[1], `select * from team_picks`)).rows.length === 1, 'teammate sees pick');
ok((await as(S[2], `select * from team_picks`)).rows.length === 0, 'other team cannot see pick');
let r = (await as(S[1], `select confirm_team_choice($1,1) r`, [q1])).rows[0].r;
ok(r.correct === false && r.points_left === 4, 'wrong first try → 4 points left');
await expectError(S[0], `select set_pick($1,1)`, [q1], /already tried/, 'cannot re-pick a tried option');
r = (await as(S[0], `select confirm_team_choice($1,2) r`, [q1])).rows[0].r;
ok(r.correct === true, 'second try correct');
await expectError(S[0], `select confirm_team_choice($1,3)`, [q1], /already finished/, 'cannot answer after solving');
r = (await as(S[0], `select confirm_team_choice($1,0) r`, [q2])).rows[0].r;
ok(r.correct === true, 'team 1 gets Q2 first try');
// Team 2: Q1 wrong 3 times then right (5-3=2); Q2 wrong once then right (4-1=3)
for (const ch of [0, 1, 3]) await as(S[2], `select confirm_team_choice($1,$2)`, [q1, ch]);
await as(S[3], `select confirm_team_choice($1,2)`, [q1]);
await as(S[3], `select confirm_team_choice($1,1)`, [q2]);
await as(S[3], `select confirm_team_choice($1,0)`, [q2]);

console.log('Makeup iRAT');
// Dan (S[3]) missed the iRAT; tRAT is now open.
await expectError(S[3], `select submit_irat($1,$2)`, [rat, { [q1]: [0, 0, 5, 0, 0], [q2]: [4, 0, 0, 0] }], /not open/, 'absent student blocked without a makeup');
await expectError(S[3], `insert into irat_makeups(assessment_id,email) values ($1,$2)`, [rat, S[3]], /policy|permission/i, 'students cannot grant themselves a makeup');
await as(I, `insert into irat_makeups(assessment_id,email,until) values ($1,$2, now() - interval '1 hour')`, [rat, S[3]]);
await expectError(S[3], `select submit_irat($1,$2)`, [rat, { [q1]: [0, 0, 5, 0, 0], [q2]: [4, 0, 0, 0] }], /not open/, 'expired makeup does not reopen the iRAT');
await as(I, `update irat_makeups set until = now() + interval '2 days' where assessment_id=$1 and email=$2`, [rat, S[3]]);
{
  const r2 = (await as(I, `insert into assessments(course_id,title,kind,status) values ($1,'RAT 2','rat','trat') returning id`, [course])).rows[0].id;
  const r2q = (await as(I, `insert into questions(assessment_id,position,stem,options) values ($1,1,'Q',array['x','y']) returning id`, [r2])).rows[0].id;
  await as(I, `insert into answer_keys values ($1,0)`, [r2q]);
  await as(I, `insert into irat_makeups(assessment_id,email) values ($1,$2)`, [r2, S[3]]);
  await expectError(S[3], `select set_pick($1,0)`, [r2q], /makeup iRAT/, 'pending makeup blocks team picks');
  await expectError(S[3], `select confirm_team_choice($1,0)`, [r2q], /makeup iRAT/, 'pending makeup blocks confirming team answers');
  await as(I, `delete from assessments where id=$1`, [r2]);
}
await as(I, `update questions set reveal='answer' where id=$1`, [q1]);
ok((await as(S[3], `select * from answer_keys`)).rows.length === 0, 'pending makeup hides revealed answer key');
await as(S[3], `select submit_irat($1,$2)`, [rat, { [q1]: [1, 0, 4, 0, 0], [q2]: [0, 0, 0, 4] }]);   // 4 + 0
ok((await as(S[3], `select * from answer_keys`)).rows.length === 1, 'key visible again after makeup submitted');
await expectError(S[3], `select submit_irat($1,$2)`, [rat, { [q1]: [1, 0, 4, 0, 0], [q2]: [0, 0, 0, 4] }], /already submitted/, 'makeup can only be used once');
await as(I, `update questions set reveal='hidden' where id=$1`, [q1]);

console.log('Burns & appeals');
await expectError(S[0], `select set_burn($1,true)`, [q2], /missed/, 'cannot burn a question answered right first time');
await as(S[0], `select set_burn($1,true)`, [q1]);
await as(S[2], `select set_burn($1,true)`, [q2]);
await expectError(S[2], `select save_appeal($1,'short',true)`, [q2], /few sentences/, 'appeal needs some text');
await expectError(S[2], `select save_appeal($1,'x',false)`, [q1], /burning question first/, 'appeal needs a burn flag');
await as(S[2], `select save_appeal($1,'Option A is also defensible because the chapter says so on p. 12.',true)`, [q2]);
await as(S[0], `select save_appeal($1,'We think B and C both describe throughput accurately per the reading.',true)`, [q1]);
await expectError(S[3], `select save_appeal($1,'changing it after submit......',false)`, [q2], /already submitted/, 'cannot edit submitted appeal');
await expectError(S[2], `select review_appeal($1,$2,'approved',null)`, [q2, t2], /Instructors only/, 'students cannot approve');
await as(I, `select review_appeal($1,$2,'approved','Good point')`, [q2, t2]);
await as(I, `select review_appeal($1,$2,'denied','Chapter is explicit')`, [q1, t1]);

console.log('Scores');
await expectError(S[0], `select * from assessment_scores($1)`, [rat], /not available/, 'students cannot see scores before release');
const sc = Object.fromEntries((await as(I, `select * from assessment_scores($1)`, [rat])).rows.map(x => [x.email, x]));
ok(sc[S[0]].irat === 9 && sc[S[0]].irat_max === 9, 'Ann iRAT 9/9');
ok(sc[S[1]].irat === 5, 'Ben iRAT 5 (3+2)');
ok(sc[S[2]].irat === 0, 'Cat iRAT 0');
ok(sc[S[3]].irat_submitted === true && sc[S[3]].irat === 4, 'Dan makeup iRAT scored 4');
ok(sc[S[0]].team_score === 8, 'Team 1 = 4 + 4 = 8 (appeal denied)');
ok(sc[S[2]].team_score === 6, 'Team 2 = 2 + 4 (appeal approved) = 6');
const grid = (await as(I, `select * from team_question_scores($1)`, [rat])).rows;
ok(grid.find(g => g.team_id === t2 && g.qpos === 1).tries === 4, 'grid shows 4 tries for Team 2 Q1');
await as(I, `update assessments set scores_released=true where id=$1`, [rat]);
const mine = (await as(S[1], `select * from assessment_scores($1)`, [rat])).rows;
ok(mine.length === 1 && mine[0].email === S[1], 'student sees only own score after release');

console.log('Application exercise (simultaneous)');
const ae = (await as(I, `insert into assessments(course_id,title,kind,status,feedback) values ($1,'AE 1','ae','open','simultaneous') returning id`, [course])).rows[0].id;
const aq = (await as(I, `insert into questions(assessment_id,position,stem,options) values ($1,1,'AE Q',array['x','y','z']) returning id`, [ae])).rows[0].id;
await as(I, `insert into answer_keys values ($1,1)`, [aq]);
r = (await as(S[0], `select confirm_team_choice($1,1) r`, [aq])).rows[0].r;
ok(r.correct === null && r.solved === true, 'simultaneous mode hides correctness and locks');
await expectError(S[1], `select confirm_team_choice($1,2)`, [aq], /already finished/, 'locked after one answer');
await as(S[2], `select confirm_team_choice($1,0)`, [aq]);
ok((await as(S[0], `select * from answer_keys where question_id=$1`, [aq])).rows.length === 0, 'key hidden before reveal');
await as(I, `update questions set reveal='answer' where id=$1`, [aq]);
ok((await as(S[0], `select * from answer_keys where question_id=$1`, [aq])).rows.length === 1, 'key visible after reveal');
const aeg = (await as(I, `select * from team_question_scores($1)`, [ae])).rows;
ok(aeg.find(g => g.team_id === t1).points === 3 && aeg.find(g => g.team_id === t2).points === 0, 'AE scores 3 / 0');

console.log('Open questions & images');
await expectError(I, `insert into questions(assessment_id,position,stem,options,kind) values ($1,9,'Explain',array[]::text[],'open')`, [rat], /only be used in application exercises/, 'open questions not allowed in a RAT');
await expectError(I, `insert into questions(assessment_id,position,stem,options,kind) values ($1,9,'x',array['a'],'mc')`, [ae], /check/, 'MC still needs 2+ options');
const oq = (await as(I, `insert into questions(assessment_id,position,stem,options,kind,image_url) values ($1,2,'Compute the throughput',array[]::text[],'open','https://x/y.png') returning id`, [ae])).rows[0].id;
await as(I, `insert into model_answers values ($1,'12 units/hr')`, [oq]);
await expectError(S[0], `insert into model_answers values ($1,'x') on conflict (question_id) do update set body='x'`, [oq], /policy|permission/i, 'students cannot write model answers');
ok((await as(S[0], `select * from model_answers where question_id=$1`, [oq])).rows.length === 0, 'model answer hidden from students before reveal');
ok(!('model_answer' in (await as(S[0], `select * from questions where id=$1`, [oq])).rows[0]), 'question rows no longer carry the model answer');
await as(I, `update questions set reveal='answer' where id=$1`, [oq]);
ok((await as(S[0], `select body from model_answers where question_id=$1`, [oq])).rows[0]?.body === '12 units/hr', 'model answer visible after reveal');
await as(I, `update questions set reveal='hidden' where id=$1`, [oq]);
await expectError(S[0], `select submit_open_answer($1,'  ')`, [oq], /Write your team/, 'empty answer rejected');
await as(S[0], `select submit_open_answer($1,'About 12 per hour because the bottleneck is station 2')`, [oq]);
await expectError(S[1], `select submit_open_answer($1,'different')`, [oq], /already submitted/, 'one answer per team');
ok((await as(S[1], `select * from open_answers where question_id=$1`, [oq])).rows.length === 1, 'teammate sees the submitted answer');
ok((await as(S[2], `select * from open_answers where question_id=$1`, [oq])).rows.length === 0, 'other team cannot see it');
ok((await as(S[1], `select solved from team_progress where question_id=$1`, [oq])).rows[0].solved === true, 'open answer marks the question done');
const g7 = (await as(I, `select * from team_question_scores($1)`, [ae])).rows.find((g) => g.question_id === oq && g.team_id === t1);
ok(g7.points === 0 && g7.max_points === 0, 'open questions add no points');
await as(I, `select reset_team_question($1,$2)`, [oq, t1]);
ok((await as(I, `select * from open_answers where question_id=$1`, [oq])).rows.length === 0, 'reset clears the open answer');
ok((await db.query(`select public from storage.buckets where id='question-images'`)).rows[0]?.public === true, 'image bucket created');

console.log('Team photos');
{
  const path = `${t1}/${aq}/abc.jpg`
  await as(S[0], `insert into storage.objects(bucket_id,name) values ('team-uploads',$1)`, [path]);
  await expectError(S[2], `insert into storage.objects(bucket_id,name) values ('team-uploads',$1)`, [`${t1}/${aq}/evil.jpg`], /policy/, 'other team cannot upload into our folder');
  await as(S[0], `insert into note_images(question_id,team_id,path) values ($1,$2,$3)`, [aq, t1, path]);
  await expectError(S[0], `insert into note_images(question_id,team_id,path) values ($1,$2,$3)`, [aq, t1, `${t2}/${aq}/x.jpg`], /policy/, 'photo record must point into own team folder');
  ok((await as(S[1], `select * from storage.objects where bucket_id='team-uploads'`)).rows.length === 1, 'teammate can view the photo');
  ok((await as(S[2], `select * from storage.objects where bucket_id='team-uploads'`)).rows.length === 0, 'other team cannot view the photo');
  ok((await as(I, `select * from storage.objects where bucket_id='team-uploads'`)).rows.length === 1, 'instructor can view the photo');
  ok((await as(S[2], `select * from note_images`)).rows.length === 0, 'other team cannot see the photo record');
  ok((await db.query(`select public from storage.buckets where id='team-uploads'`)).rows[0].public === false, 'team photo bucket is private');
}

console.log('Notes');
await as(S[0], `insert into notes(question_id,team_id,doc,plain) values ($1,$2,'','hi')`, [aq, t1]);
await expectError(S[2], `insert into notes(question_id,team_id,doc,plain) values ($1,$2,'','x')`, [aq, t1], /policy|permission/i, 'other team cannot write our notepad');
ok((await as(S[2], `select * from notes`)).rows.length === 0, 'other team cannot read our notepad');

console.log('Peer evaluation');
// RAT: both teams finished every question, so peer eval is open during the tRAT.
await as(I, `update assessments set status='trat', scores_released=false, peer_released=false, peer_eval=true, peer_open=false where id=$1`, [rat]);
await expectError(S[0], `select submit_peer_eval($1,$2)`, [rat, [{ reviewee: S[1], prepared: 4, contributed: 2 }]], /not open/, 'peer eval closed until the instructor opens it');
await as(I, `update assessments set peer_open=true where id=$1`, [rat]);
await expectError(S[0], `select submit_peer_eval($1,$2)`, [rat, [{ reviewee: S[2], prepared: 5, contributed: 5 }]], /Unknown teammate/, 'cannot rate someone on another team');
await expectError(S[0], `select submit_peer_eval($1,$2)`, [rat, [{ reviewee: S[1], prepared: 6, contributed: 5 }]], /1.5|check/, 'ratings limited to 1-5');
await as(S[0], `select submit_peer_eval($1,$2)`, [rat, [{ reviewee: S[1], prepared: 4, contributed: 2, comment_peer: 'Talk more!', comment_instructor: 'Was on phone' }]]);
await expectError(S[0], `select submit_peer_eval($1,$2)`, [rat, [{ reviewee: S[1], prepared: 4, contributed: 2 }]], /already submitted/, 'cannot resubmit');
ok((await as(S[1], `select * from peer_reviews`)).rows.length === 0, 'reviewee cannot read raw reviews');
await expectError(S[1], `select * from my_peer_feedback($1)`, [rat], /Not released/, 'feedback hidden until released');
await as(I, `update assessments set peer_released=true where id=$1`, [rat]);
const fb = (await as(S[1], `select * from my_peer_feedback($1)`, [rat])).rows[0];
ok(fb.n === 1 && Number(fb.contributed) === 2 && fb.comments[0] === 'Talk more!', 'released feedback shows averages + anonymous comment');
ok(!JSON.stringify(fb).includes('phone'), 'private instructor comment not shown to student');
{
  const one = (await as(S[1], `select * from my_peer_summary($1)`, [course])).rows;
  ok(one.length === 1 && one[0].n === 1 && one[0].prepared === null && one[0].comments.length === 0, 'course summary hides details with only 1 rating');
  // A second teammate joins Team 1 and rates Ben too.
  await as(I, `insert into enrollments values ($1,'e@byui.edu','Eve',$2)`, [course, t1]);
  await as('e@byui.edu', `select submit_peer_eval($1,$2)`, [rat, [{ reviewee: S[0], prepared: 5, contributed: 5 }, { reviewee: S[1], prepared: 2, contributed: 4, comment_peer: 'Good ideas' }]]);
  const two = (await as(S[1], `select * from my_peer_summary($1)`, [course])).rows[0];
  ok(two.n === 2 && Number(two.prepared) === 3 && Number(two.contributed) === 3 && two.comments.length === 2, 'course summary shows averages + comments once 2 ratings');
  ok(!JSON.stringify(two).includes('phone') && !JSON.stringify(two).includes('@'), 'summary has no reviewer names or private notes');
  await expectError('stranger@byui.edu', `select * from my_peer_summary($1)`, [course], /Not enrolled/, 'outsiders cannot call it');
  await db.query(`delete from peer_reviews where reviewer='e@byui.edu'`); await db.query(`delete from enrollments where email='e@byui.edu'`);
}
const ps = (await as(I, `select * from peer_summary($1,$2)`, [course, rat])).rows.find((r) => r.email === S[1]);
ok(ps.received === 1 && Number(ps.prepared) === 4, 'instructor summary');
const aeOpen = (await as(I, `insert into assessments(course_id,title,kind,status) values ($1,'AE 2','ae','open') returning id`, [course])).rows[0].id;
await as(I, `insert into questions(assessment_id,position,stem,options) values ($1,1,'Q',array['x','y'])`, [aeOpen]);
ok((await as(S[0], `select peer_eval_open($1) o`, [aeOpen])).rows[0].o === false, 'new activities have no peer eval by default');
await as(I, `update assessments set peer_eval=true, peer_open=true where id=$1`, [aeOpen]);
ok((await as(S[0], `select peer_eval_open($1) o`, [aeOpen])).rows[0].o === true, 'opens when instructor opens it, even before the team finishes');

console.log('Modeler homework');
const hw = (await as(I, `insert into assessments(course_id,title,kind) values ($1,'Ch 5 homework','hw') returning id`, [course])).rows[0].id;
await expectError(I, `insert into questions(assessment_id,position,stem,options) values ($1,1,'mc in hw',array['a','b'])`, [hw], /model problems only/, 'homework refuses multiple-choice questions');
await expectError(I, `insert into questions(assessment_id,position,stem,options,kind) values ($1,9,'model in rat','{}','model')`, [rat], /only be used in homework/, 'a RAT refuses model problems');
const mq = (await as(I, `insert into questions(assessment_id,position,stem,options,kind) values ($1,1,'Problem 5.17a','{}','model') returning id`, [hw])).rows[0].id;
await as(I, `update assessments set status='open' where id=$1`, [hw]);
await expectError(S[0], `select submit_model($1,'{}'::jsonb,'optimal',3600)`, [mq], /key/, 'no submissions before the key is set');
await as(I, `insert into model_keys values ($1,'max','optimal',3600,'{"sense":"max"}'::jsonb)`, [mq]);
ok((await as(S[0], `select * from model_keys`)).rows.length === 0, 'students cannot read the key while open');
let mr = (await as(S[0], `select submit_model($1,'{"sense":"max"}'::jsonb,'optimal',4200) r`, [mq])).rows[0].r;
ok(!mr.correct && /higher/.test(mr.feedback) && mr.attempt === 1, 'too-high answer gets a "limit missing" hint');
mr = (await as(S[0], `select submit_model($1,'{"sense":"max"}'::jsonb,'infeasible',null) r`, [mq])).rows[0].r;
ok(!mr.correct && /no feasible plan/.test(mr.feedback), 'infeasible model gets a sign hint');
mr = (await as(S[0], `select submit_model($1,'{"sense":"max"}'::jsonb,'optimal',3600.0000001) r`, [mq])).rows[0].r;
ok(mr.correct && mr.attempt === 3 && Number(mr.credit) === 0.7, 'correct on try 3 earns 70%');
await expectError(S[0], `select submit_model($1,'{"sense":"max"}'::jsonb,'optimal',3600)`, [mq], /already have this one right/, 'no resubmitting after correct');
mr = (await as(S[1], `select submit_model($1,'{"sense":"max"}'::jsonb,'optimal',3600) r`, [mq])).rows[0].r;
ok(mr.correct && Number(mr.credit) === 1, 'correct on the first try earns full credit');
await expectError(S[0], `insert into model_submissions(question_id,email,attempt,model,status,correct,feedback) values ($1,$2,9,'{}','optimal',true,'x')`, [mq, S[0]], /permission|denied/i, 'students cannot write submissions directly');
ok((await as(S[1], `select * from model_submissions`)).rows.every((x) => x.email === S[1]), 'students see only their own submissions');
const msc = (await as(I, `select * from model_scores($1)`, [hw])).rows;
ok(msc.length === 4 && Number(msc.find((x) => x.email === S[0]).credit) === 0.7 && msc.find((x) => x.email === S[2]).attempts === 0, 'instructor scores list every student');
ok((await as(S[0], `select * from model_scores($1)`, [hw])).rows.length === 1, 'a student sees only their own score');
await as(I, `update assessments set status='closed' where id=$1`, [hw]);
await expectError(S[2], `select submit_model($1,'{"sense":"max"}'::jsonb,'optimal',3600)`, [mq], /not open/, 'no submissions after closing');
ok((await as(S[0], `select * from model_keys`)).rows.length === 1, 'students see the key after closing');

console.log('Team models in application exercises');
await expectError(I, `insert into questions(assessment_id,position,stem,options,kind) values ($1,8,'open in hw','{}','open')`, [hw], /only be used in application/, 'homework still refuses open questions');
const tm = (await as(I, `insert into questions(assessment_id,position,stem,options,kind) values ($1,20,'Riverbend: build the model','{}','model') returning id`, [ae])).rows[0].id;
const res = `{"status":"optimal","value":4500,"x":{"K":5,"P":5},"binding":["Molding","Assembly"]}`;
await expectError(S[0], `select submit_team_model($1,'{"sense":"max"}'::jsonb,$2::jsonb)`, [tm, res], /model is missing/, 'a model without variables is refused');
await expectError(S[0], `select submit_team_model($1,'{"sense":"max","vars":[]}'::jsonb,'{"status":"empty"}'::jsonb)`, [tm], /Solve the model/, 'an unsolved model is refused');
await as(S[0], `select submit_team_model($1,'{"sense":"max","vars":[{"id":"K"}]}'::jsonb,$2::jsonb)`, [tm, res]);
await expectError(S[1], `select submit_team_model($1,'{"sense":"max","vars":[{"id":"K"}]}'::jsonb,$2::jsonb)`, [tm, res], /already submitted/, 'one model per team');
ok((await as(S[1], `select * from team_models`)).rows.length === 1, 'a teammate sees the team model');
ok((await as(S[2], `select * from team_models`)).rows.length === 0, 'another team cannot see it');
ok((await as(S[1], `select solved from team_progress where question_id=$1`, [tm])).rows[0]?.solved === true, 'submitting marks the team done');
await expectError(S[2], `insert into team_models(question_id,team_id,model,result,submitted_by) values ($1,$2,'{}','{}','x')`, [tm, t2], /permission|denied/i, 'students cannot write team models directly');
await as(I, `select reset_team_question($1,$2)`, [tm, t1]);
ok((await as(I, `select * from team_models where question_id=$1`, [tm])).rows.length === 0, 'reset clears the team model');
await expectError(S[2], `select submit_team_model($1,'{"sense":"max","vars":[{"id":"K"}]}'::jsonb,$2::jsonb)`, [mq, res], /does not take a model|not open/, 'team models only for model questions in an open exercise');
await as(I, `insert into model_keys values ($1,'max','optimal',4500,'{"sense":"max"}'::jsonb)`, [tm]);
ok((await as(S[0], `select * from model_keys where question_id=$1`, [tm])).rows.length === 0, 'App Ex key hidden before the reveal');
await as(I, `update questions set reveal='answer' where id=$1`, [tm]);
ok((await as(S[0], `select * from model_keys where question_id=$1`, [tm])).rows.length === 1, 'App Ex key readable after the reveal');
await expectError(S[0], `insert into model_keys values ($1,'max','optimal',1,'{}'::jsonb)`, [q1], /permission|denied|policy/i, 'students cannot write keys');

console.log('Follow the driver');
await as(I, `update questions set reveal='hidden' where id=$1`, [tm]);
await as(S[0], `select save_team_draft($1,'{"sense":"max","vars":[]}'::jsonb,'max: 400K','alg')`, [tm]);
let dr = (await as(S[1], `select * from team_drafts where question_id=$1`, [tm])).rows[0];
ok(dr?.driver === S[0] && dr.alg === 'max: 400K', 'the first editor becomes the driver; a teammate sees the draft');
await expectError(S[1], `select save_team_draft($1,'{}'::jsonb,'x','alg')`, [tm], /Ann is driving/, 'a follower cannot overwrite the driver');
ok((await as(S[2], `select * from team_drafts`)).rows.length === 0, 'another team cannot see the draft');
await as(S[1], `select take_team_drive($1)`, [tm]);
await as(S[1], `select save_team_draft($1,'{"sense":"max","vars":[]}'::jsonb,'max: 400K + 500P','alg')`, [tm]);
dr = (await as(S[0], `select * from team_drafts where question_id=$1`, [tm])).rows[0];
ok(dr.driver === S[1] && dr.alg === 'max: 400K + 500P', 'take over: the new driver saves and the old one follows');
await expectError(S[0], `insert into team_drafts(question_id,team_id,driver) values ($1,$2,$3)`, [tm, t1, S[0]], /permission|denied/i, 'students cannot write drafts directly');
await as(I, `select reset_team_question($1,$2)`, [tm, t1]);
ok((await as(S[0], `select * from team_drafts where question_id=$1`, [tm])).rows.length === 0, 'reset clears the draft');

console.log('Archiving');
await as(I, `update assessments set archived_at=now() where id=$1`, [ae]);
ok((await as(S[0], `select * from assessments where id=$1`, [ae])).rows.length === 0, 'archived activity hidden from students');
ok((await as(I, `select * from assessments where id=$1`, [ae])).rows.length === 1, 'archived activity still visible to instructor');
await expectError(S[0], `select confirm_team_choice($1,0)`, [aq], /archived/, 'no team answers on an archived activity');
await expectError(S[0], `update notes set plain='x' where question_id=$1`, [aq], /archived/, 'no notepad edits on an archived activity');
await as(I, `update assessments set archived_at=null where id=$1`, [ae]);
ok((await as(S[0], `select * from assessments where id=$1`, [ae])).rows.length === 1, 'restored activity visible again');
await as(I, `update courses set archived_at=now() where id=$1`, [course]);
ok((await as(S[0], `select * from courses`)).rows.length === 0 && (await as(S[0], `select * from assessments`)).rows.length === 0, 'archived course hides course and its activities');
ok((await as(I, `select * from courses`)).rows.length === 1, 'instructor still sees archived course');
await as(I, `update courses set archived_at=null where id=$1`, [course]);
ok((await as(S[0], `select * from courses`)).rows.length === 1, 'restored course visible again');

console.log('Deleting');
ok((await as(S[0], `delete from assessments where id=$1 returning id`, [ae])).rows.length === 0, 'student cannot delete an activity');
await as(I, `delete from assessments where id=$1`, [ae]);
ok((await db.query(`select count(*)::int n from questions where assessment_id=$1`, [ae])).rows[0].n === 0, 'deleting an activity removes its questions');
ok((await as(S[0], `delete from courses where id=$1 returning id`, [course])).rows.length === 0, 'student cannot delete the course');
await as(I, `delete from courses where id=$1`, [course]);
const left = (await db.query(`select (select count(*) from enrollments)+(select count(*) from team_attempts)+(select count(*) from irat_responses)+(select count(*) from peer_reviews)+(select count(*) from appeals) n`)).rows[0].n;
ok(Number(left) === 0, 'deleting a course removes all its student data');

console.log(fails ? `\n${fails} FAILED` : '\nAll tests passed');
process.exit(fails ? 1 : 0);
