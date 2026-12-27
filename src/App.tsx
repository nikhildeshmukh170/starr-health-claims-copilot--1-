import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppShell } from './layouts/AppShell';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ClaimsQueuePage } from './pages/ClaimsQueuePage';
import { ClaimWorkspacePage } from './pages/ClaimWorkspacePage';
import { DocumentsPage } from './pages/DocumentsPage';
import { FraudCentrePage } from './pages/FraudCentrePage';
import { PolicyLibraryPage } from './pages/PolicyLibraryPage';
import { EvaluationCentrePage } from './pages/EvaluationCentrePage';
import { SoapIntegrationPage } from './pages/SoapIntegrationPage';
import { AuditTrailPage } from './pages/AuditTrailPage';
import { AdjudicationWorkbenchPage } from './pages/AdjudicationWorkbenchPage';
import { SettingsPage } from './pages/SettingsPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

function AuthenticatedRoutes() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#e2eded] flex items-center justify-center text-sm text-[#4b6160]">
        Loading Starr Health Claims Copilot…
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/claims" element={<ClaimsQueuePage />} />
        <Route path="/claims/:claimId" element={<ClaimWorkspacePage />} />
        <Route path="/documents" element={<DocumentsPage />} />
        <Route path="/workbench" element={<AdjudicationWorkbenchPage />} />
        <Route path="/fraud" element={<FraudCentrePage />} />
        <Route path="/policies" element={<PolicyLibraryPage />} />
        <Route path="/integration" element={<SoapIntegrationPage />} />
        <Route path="/audit" element={<AuditTrailPage />} />
        <Route path="/evaluations" element={<EvaluationCentrePage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <AuthenticatedRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
