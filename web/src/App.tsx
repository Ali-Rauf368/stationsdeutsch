import { BookOpen, CircleHelp, GraduationCap, House, Settings as SettingsIcon } from "lucide-react";
import { useEffect } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import { useMe } from "./api.ts";
import { Auth } from "./pages/Auth.tsx";
import { Home } from "./pages/Home.tsx";
import { Learn } from "./pages/Learn.tsx";
import { QuizPage } from "./pages/Quiz.tsx";
import { Settings } from "./pages/Settings.tsx";
import { Words } from "./pages/Words.tsx";
import { ErrorBoundary, Failed, Loading } from "./ui.tsx";

const NAV = [
  { to: "/", label: "Today", icon: House },
  { to: "/learn", label: "Learn", icon: GraduationCap },
  { to: "/quiz", label: "Quiz", icon: CircleHelp },
  { to: "/words", label: "Words", icon: BookOpen },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

export function App() {
  const me = useMe();
  const { pathname } = useLocation();
  // Braces matter: newer browsers return a promise here, which React would take for a cleanup function.
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  if (me.isPending) return <main><Loading /></main>;
  if (me.error) return <main><Failed error={me.error} retry={() => void me.refetch()} /></main>;
  if (!me.data) return <Auth />;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <span className="brand" lang="de">Stationsdeutsch</span>
        <nav aria-label="Main">
          {NAV.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end><Icon aria-hidden /><span>{label}</span></NavLink>)}
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <ErrorBoundary key={pathname}>
          <Routes>
            <Route path="/" element={<Home user={me.data} />} />
            <Route path="/learn" element={<Learn />} />
            <Route path="/quiz" element={<QuizPage />} />
            <Route path="/words" element={<Words />} />
            <Route path="/settings" element={<Settings user={me.data} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </>
  );
}
