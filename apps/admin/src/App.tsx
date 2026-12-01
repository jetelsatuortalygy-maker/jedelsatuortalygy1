import { Route, Routes } from 'react-router-dom';
import { AdminLayout } from './AdminLayout';
import { DashboardPage } from './pages/DashboardPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { MENU } from './menu';

export function App() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<DashboardPage />} />
        {MENU.filter((m) => m.path !== '/').map((m) => (
          <Route key={m.key} path={m.path.slice(1)} element={<PlaceholderPage menuKey={m.key} stage={m.stage} />} />
        ))}
        <Route path="*" element={<PlaceholderPage menuKey="dashboard" stage={0} />} />
      </Route>
    </Routes>
  );
}
