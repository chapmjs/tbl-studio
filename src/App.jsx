import { HashRouter, Link, Route, Routes } from 'react-router-dom'
import { configured } from './lib/supabase'
import { AuthProvider, useAuth } from './lib/auth'
import SignIn from './pages/SignIn'
import Home from './pages/Home'
import Course from './pages/Course'
import StudentAssessment from './pages/StudentAssessment'
import InstructorAssessment from './pages/InstructorAssessment'
import Projector from './pages/Projector'

export default function App() {
  if (!configured) return <NotConfigured />
  return (
    <AuthProvider>
      <HashRouter>
        <Shell />
      </HashRouter>
    </AuthProvider>
  )
}

function Shell() {
  const { session, profile, signOut } = useAuth()
  if (session === undefined) return <div className="center muted">Loading…</div>
  if (!session) return <SignIn />
  return (
    <Routes>
      <Route path="/project/:id" element={<Projector />} />
      <Route path="*" element={
        <>
          <header className="topbar">
            <Link to="/" className="brand">TBL Studio</Link>
            <span className="spacer" />
            <span className="muted small">{profile?.name || session.user.email}</span>
            <button className="link" onClick={signOut}>Sign out</button>
          </header>
          <main className="page">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/c/:courseId" element={<Course />} />
              <Route path="/a/:id" element={<StudentAssessment />} />
              <Route path="/i/:id" element={<InstructorAssessment />} />
            </Routes>
          </main>
        </>
      } />
    </Routes>
  )
}

function NotConfigured() {
  return (
    <div className="center card narrow">
      <h1>TBL Studio</h1>
      <p>This copy isn't connected to a database yet. Create <code>.env.local</code> from <code>.env.example</code> with your
        Supabase URL and publishable key, then restart <code>npm run dev</code>. See the README for the full setup.</p>
    </div>
  )
}
