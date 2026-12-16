import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ReviewListPage } from './pages/ReviewListPage';
import { ReviewPage } from './pages/ReviewPage';
import { EditListPage } from './pages/EditListPage';
import { EditPage } from './pages/EditPage';
import { ProjectListPage } from './pages/ProjectListPage';
import { ProjectPage } from './pages/ProjectPage';
import { AuthContext, useAuthProvider } from './hooks/useAuth';

/**
 * The reviewer. Every finished video, and one video as its parts.
 *
 * The SLOT MAKER (/edit): load raw footage, scrub it, keep ranges as slots, cut them to clip files.
 * Served by scripts/slotmaker-api.mjs.
 *
 * The EDITOR (/projects): video-bright's project editor — storyboard, timeline with trim handles,
 * slot panel, render — which this app was copied from. Switched on 2026-09-29 with its pages and
 * components unchanged; scripts/editor-api.mjs answers its calls from files (one slot-maker edit =
 * one project, one clip file = one slot). It is the base the editing features grow on.
 */
export default function App() {
  const auth = useAuthProvider();
  return (
    <AuthContext.Provider value={auth}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<ReviewListPage />} />
          <Route path="/review/:project" element={<ReviewPage />} />
          <Route path="/edit" element={<EditListPage />} />
          <Route path="/edit/:project/:stem" element={<EditPage />} />
          <Route path="/projects" element={<ProjectListPage />} />
          <Route path="/projects/:id" element={<ProjectPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthContext.Provider>
  );
}
