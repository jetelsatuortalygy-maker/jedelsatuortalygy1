import { Route, Routes } from 'react-router-dom';
import { Layout } from './Layout';
import { HomePage } from './pages/HomePage';
import { RulesPage, LegalDocPage } from './pages/RulesPage';
import { AboutPage } from './pages/AboutPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { CabinetPage } from './pages/cabinet/CabinetPage';
import { CabinetFrame } from './pages/cabinet/CabinetFrame';
import { RequireAuth } from './lib/auth';
import { LotPage } from './pages/lots/LotPage';
import { SellerLotsPage } from './pages/seller/SellerLotsPage';
import { SellerLotEditPage } from './pages/seller/SellerLotEditPage';
import { ParticipatePage } from './pages/wallet/ParticipatePage';
import { AuctionPage } from './pages/auction/AuctionPage';
import { ProtocolPage } from './pages/auction/ProtocolPage';
import { DemoPayPage } from './pages/wallet/DemoPayPage';
import { TransferPayPage } from './pages/wallet/TransferPayPage';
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
        <Route path="about" element={<AboutPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="register" element={<RegisterPage />} />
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
        <Route
          path="lots/:id/participate"
          element={
            <RequireAuth>
              <ParticipatePage />
            </RequireAuth>
          }
        />
        <Route
          path="pay/:paymentId"
          element={
            <RequireAuth>
              <TransferPayPage />
            </RequireAuth>
          }
        />
        <Route path="cabinet" element={<CabinetFrame />}>
          <Route index element={<CabinetPage />} />
          <Route path="lots" element={<SellerLotsPage />} />
          {(['lots/new', 'lots/:id'] as const).map((p) => (
            <Route key={p} path={p} element={<SellerLotEditPage key={p} />} />
          ))}
          <Route path="wallet" element={<WalletPage />} />
          <Route path="participations" element={<ParticipationsPage />} />
          <Route path="deals" element={<DealsPage />} />
          <Route path="deals/:id" element={<DealPage />} />
        </Route>
        <Route path="demo/pay/:id" element={<DemoPayPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
