import { Route, Routes } from 'react-router-dom';
import { Layout } from './Layout';
import { HomePage } from './pages/HomePage';
import { RulesPage, LegalDocPage } from './pages/RulesPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { CabinetPage } from './pages/cabinet/CabinetPage';
import { RequireAuth } from './lib/auth';
import { LotPage } from './pages/lots/LotPage';
import { SellerLotsPage } from './pages/seller/SellerLotsPage';
import { SellerLotEditPage } from './pages/seller/SellerLotEditPage';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="rules" element={<RulesPage />} />
        <Route path="rules/:type" element={<LegalDocPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route
          path="cabinet"
          element={
            <RequireAuth>
              <CabinetPage />
            </RequireAuth>
          }
        />
        <Route path="lots/:id" element={<LotPage />} />
        {(['cabinet/lots', 'cabinet/lots/new', 'cabinet/lots/:id'] as const).map((p) => (
          <Route
            key={p}
            path={p}
            element={
              <RequireAuth>
                {p === 'cabinet/lots' ? <SellerLotsPage /> : <SellerLotEditPage key={p} />}
              </RequireAuth>
            }
          />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
