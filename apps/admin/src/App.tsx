import { Route, Routes } from 'react-router-dom';
import { AdminLayout } from './AdminLayout';
import { DashboardPage } from './pages/DashboardPage';
import { PlaceholderPage } from './pages/PlaceholderPage';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';
import { UserCardPage } from './pages/UserCardPage';
import { OrganizationsPage } from './pages/OrganizationsPage';
import { OrganizationCardPage } from './pages/OrganizationCardPage';
import { VerificationsPage } from './pages/VerificationsPage';
import { KycCardPage } from './pages/KycPages';
import { LegalPage } from './pages/LegalPage';
import { OperatorPage } from './pages/OperatorPage';
import { AdminsPage } from './pages/AdminsPage';
import { DemoPage } from './pages/DemoPage';
import { RequireAdmin } from './lib/auth';
import { ModerationPage } from './pages/lots/ModerationPage';
import { LotsPage } from './pages/lots/LotsPage';
import { CalendarPage } from './pages/lots/CalendarPage';
import { LotReviewPage } from './pages/lots/LotReviewPage';
import { ChecklistsPage } from './pages/lots/ChecklistsPage';
import { PaymentsPage } from './pages/money/PaymentsPage';
import { ReceiptCardPage, ReceiptsPage } from './pages/money/ReceiptsPage';
import { FinancePage } from './pages/money/FinancePage';
import { MonitorPage } from './pages/auction/MonitorPage';
import { AuctionBidsPage } from './pages/auction/AuctionBidsPage';
import { DealsBoardPage } from './pages/deals/DealsBoardPage';
import { DealCardPage } from './pages/deals/DealCardPage';
import { PayoutsPage } from './pages/security/PayoutsPage';
import { ApprovalsPage } from './pages/security/ApprovalsPage';
import { DisputeCardPage, DisputesPage } from './pages/security/DisputesPage';
import { SanctionsPage } from './pages/security/SanctionsPage';
import { AuditPage } from './pages/security/AuditPage';
import { MENU } from './menu';

const READY: Record<string, JSX.Element> = {
  users: <UsersPage />,
  organizations: <OrganizationsPage />,
  verifications: <VerificationsPage />,
  legal: <LegalPage />,
  operator: <OperatorPage />,
  admins: <AdminsPage />,
  demo: <DemoPage />,
  moderation: <ModerationPage />,
  lots: <LotsPage />,
  calendar: <CalendarPage />,
  payments: <PaymentsPage />,
  receipts: <ReceiptsPage />,
  finance: <FinancePage />,
  monitor: <MonitorPage />,
  deals: <DealsBoardPage />,
  payouts: <PayoutsPage />,
  approvals: <ApprovalsPage />,
  disputes: <DisputesPage />,
  sanctions: <SanctionsPage />,
  audit: <AuditPage />,
  settings: <ChecklistsPage />,
};

export function App() {
  return (
    <Routes>
      <Route path="login" element={<LoginPage />} />
      <Route
        element={
          <RequireAdmin>
            <AdminLayout />
          </RequireAdmin>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="users/:id" element={<UserCardPage />} />
        <Route path="organizations/:id" element={<OrganizationCardPage />} />
        <Route path="lots/:id" element={<LotReviewPage />} />
        <Route path="auctions/:id" element={<AuctionBidsPage />} />
        <Route path="deals/:id" element={<DealCardPage />} />
        <Route path="disputes/:id" element={<DisputeCardPage />} />
        <Route path="verifications/kyc/:id" element={<KycCardPage />} />
        <Route path="receipts/:id" element={<ReceiptCardPage />} />
        {MENU.filter((m) => m.path !== '/').map((m) => (
          <Route
            key={m.key}
            path={m.path.slice(1)}
            element={READY[m.key] ?? <PlaceholderPage menuKey={m.key} stage={m.stage} />}
          />
        ))}
        <Route path="*" element={<PlaceholderPage menuKey="dashboard" stage={0} />} />
      </Route>
    </Routes>
  );
}
