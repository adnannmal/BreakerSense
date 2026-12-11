import {
  createBrowserRouter,
  Navigate,
  RouterProvider
} from "react-router-dom";

import LoginPage from "./pages/LoginPage";
import CreateAccountPage from "./pages/CreateAccountPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import SuccessPage from "./pages/OverviewPage";
import AccountPage from "./pages/AccountPage";
import SettingsPage from "./pages/ControlSettingsPage";
import MeasurementsPage from "./pages/ReadingHistoryPage";
import AppShell from "./components/RefreshShell";
import AppliancesPage from "./pages/AppliancesPage";
import ActivityPage from "./pages/ActivityPage";
import AppearanceProvider from "./context/AppearanceProvider";

function ProtectedRoute({ children }) {
  const token = sessionStorage.getItem("token");

  if (!token) {
    return <Navigate to="/" replace />;
  }

  return <AppShell>{children}</AppShell>;
}

const router = createBrowserRouter([
  { path: "/", element: <LoginPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ForgotPasswordPage /> },
  { path: "/create-account", element: <CreateAccountPage /> },
  {
    path: "/success",
    element: (
      <ProtectedRoute>
        <SuccessPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/account",
    element: (
      <ProtectedRoute>
        <AccountPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/settings",
    element: (
      <ProtectedRoute>
        <SettingsPage />
      </ProtectedRoute>
    ),
  },
  {
    path: "/measurements",
    element: (
      <ProtectedRoute>
        <MeasurementsPage />
      </ProtectedRoute>
    ),
  },
  { path: "/measurements/:metric", element: <ProtectedRoute><MeasurementsPage /></ProtectedRoute> },
  { path: "/appliances", element: <ProtectedRoute><AppliancesPage /></ProtectedRoute> },
  { path: "/activity", element: <ProtectedRoute><ActivityPage /></ProtectedRoute> },
]);

function App() {
  return <AppearanceProvider><RouterProvider router={router} /></AppearanceProvider>;
}

export default App;
