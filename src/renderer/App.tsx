import { Routes, Route, Navigate } from 'react-router-dom'
import Shell from './components/Shell'
import ProjectsPage from './views/ProjectsPage'
import ProjectPage from './views/ProjectPage'
import VideoPage from './views/VideoPage'
import SettingsPage from './views/SettingsPage'
import JobsPage from './views/JobsPage'

export default function App(): JSX.Element {
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Navigate to="/projects" replace />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectPage />} />
        <Route path="/projects/:projectId/videos/:videoId" element={<VideoPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Routes>
    </Shell>
  )
}
