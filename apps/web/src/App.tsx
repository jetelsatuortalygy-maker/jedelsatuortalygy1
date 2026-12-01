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
import { ParticipatePage } from './pages/wallet/ParticipatePage';
import { AuctionPage } from './pages/auction/AuctionPage';
import { ProtocolPage } from './pages/auction/ProtocolPage';
import { DemoPayPage } from './pages/wallet/DemoPayPage';
import { DealsPage } from './pages/deals/DealsPage';
import { DealPage } from './pages/deals/DealPage';
import { ParticipationsPage, WalletPage } from './pages/wallet/WalletPage';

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
        <Route path="lots/:id/auction" element={<AuctionPage />} />
        <Route
          path="lots/:id/protocol"
          element={
            <RequireAuth>
              <ProtocolPage />
            </RequireAuth>
          }
        />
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
        <Route
          path="lots/:id/participate"
          element={
            <RequireAuth>
              <ParticipatePage />
            </RequireAuth>
          }
        />
        <Route
          path="cabinet/wallet"
          element={
            <RequireAuth>
              <WalletPage />
            </RequireAuth>
          }
        />
        <Route
          path="cabinet/participations"
          element={
            <RequireAuth>
              <ParticipationsPage />
            </RequireAuth>
          }
        />
        <Route
          path="cabinet/deals"
          element={
            <RequireAuth>
              <DealsPage />
            </RequireAuth>
          }
        />
        <Route
          path="cabinet/deals/:id"
          element={
            <RequireAuth>
              <DealPage />
            </RequireAuth>
          }
        />
        <Route path="demo/pay/:id" element={<DemoPayPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
