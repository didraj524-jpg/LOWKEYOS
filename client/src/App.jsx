
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { Login, Register } from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Timetable from './pages/Timetable.jsx';
import Deadlines from './pages/Deadlines.jsx';
import Notes from './pages/Notes.jsx';
import Library from './pages/Library.jsx';
import Support from './pages/Support.jsx';
import Admin from './pages/Admin.jsx';
import Board from './pages/Board.jsx';
import CourseQuestions from './pages/CourseQuestions.jsx';
import Syllabus from './pages/Syllabus.jsx';
import Polls from './pages/Polls.jsx';
import MyCourses from './pages/MyCourses.jsx';
import EmailChecker from './pages/EmailChecker.jsx';
import { ForgotPassword, ResetPassword } from './pages/PasswordReset.jsx';

// Pages that need a logged-in user are wrapped in this guard.
function RequireAuth({ children }) {
  const { user, loading, offlineMode } = useAuth();
  if (loading) return <p className="center-note">Loading…</p>;
  return user ? children : <Navigate to="/login" replace />;
}

// Login/register pages bounce to the app if you are already logged in.
function RequireAdmin({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="center-note">Loading…</p>;
  return user?.isAdmin ? children : <Navigate to="/" replace />;
}

function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <p className="center-note">Loading…</p>;
  return user ? <Navigate to="/" replace /> : children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
      <Route path="/forgot-password" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
      <Route path="/reset-password" element={<GuestOnly><ResetPassword /></GuestOnly>} />

      <Route path="/" element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<Dashboard />} />
        <Route path="board" element={<Board />} />
        <Route path="questions" element={<CourseQuestions />} />
        <Route path="syllabus" element={<Syllabus />} />
        <Route path="polls" element={<Polls />} />
        <Route path="timetable" element={<Timetable />} />
        <Route path="courses" element={<MyCourses />} />
        <Route path="deadlines" element={<Deadlines />} />
        <Route path="notes" element={<Notes />} />
        <Route path="library" element={<Library />} />
        <Route path="support" element={<Support />} />
        <Route path="email-checker" element={<EmailChecker />} />
        <Route path="admin" element={<RequireAdmin><Admin /></RequireAdmin>} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
