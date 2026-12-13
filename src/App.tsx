import CustomerAccountPage from "./pages/CustomerAccountPage";
import { useEffect } from "react";
import { loadRentalPrices } from "./hooks/useRentalPrices";
import { AnimatePresence } from "framer-motion";
import { Link, Route, Routes, useLocation } from "react-router-dom";

import ProtectedRoute from "./components/auth/ProtectedRoute";
import AboutPage from "./pages/AboutPage";
import AdminDashboardPage from "./pages/AdminDashboardPage";
import AdminLoginPage from "./pages/AdminLoginPage";
import AgreementPage from "./pages/AgreementPage";
import BookingPage from "./pages/BookingPage";
import ContactPage from "./pages/ContactPage";
import EquipmentDetailPage from "./pages/EquipmentDetailPage";
import EquipmentPage from "./pages/EquipmentPage";
import HomePage from "./pages/HomePage";
import InvoicePage from "./pages/InvoicePage";
import PoliciesPage from "./pages/PoliciesPage";
import RentalRequirementsPage from "./pages/RentalRequirementsPage";

function App() {
  const location = useLocation();
  useEffect(() => {
    void loadRentalPrices();
    const refresh = () => { void loadRentalPrices(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  const routes = (
      <Routes location={location} key={location.pathname}>
        <Route path="/" element={<HomePage />} />
        <Route path="/equipment" element={<EquipmentPage />} />
        <Route path="/equipment/:id" element={<EquipmentDetailPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/book" element={<BookingPage />} />
        <Route path="/policies" element={<PoliciesPage />} />
        <Route path="/rental-requirements" element={<RentalRequirementsPage />} />
        <Route path="/account" element={<CustomerAccountPage />} />
        <Route path="/admin-login" element={<AdminLoginPage />} />

        <Route
          path="/admin"
          element={
            <ProtectedRoute>
              <AdminDashboardPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/admin/agreement/:id"
          element={
            <ProtectedRoute>
              <AgreementPage />
            </ProtectedRoute>
          }
        />

        <Route
          path="/invoice/:id"
          element={
            <ProtectedRoute>
              <InvoicePage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={
          <main className="mx-auto max-w-xl px-6 py-24 text-[#fff7ed]">
            <h1 className="text-3xl font-bold">Page unavailable</h1>
            <p className="my-5">Check the link or browse available rental equipment.</p>
            <Link to="/equipment" className="text-[#ffd06b] underline">Browse equipment</Link>
            <Link to="/" className="ml-6 underline">Home</Link>
          </main>
        } />
      </Routes>
  );

  // Staff navigation must not wait for a previous screen's exit animation.
  const staffRoute = /^\/(admin|invoice)(\/|$)/.test(location.pathname);
  return staffRoute ? routes : <AnimatePresence mode="wait">{routes}</AnimatePresence>;
}

export default App;
