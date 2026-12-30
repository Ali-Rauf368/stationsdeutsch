import { BookOpen, CircleHelp, GraduationCap, House, Settings as SettingsIcon, Users } from "lucide-react";
import { useEffect } from "react";
import { Navigate, NavLink, Route, Routes, useLocation } from "react-router";
import type { User } from "../../shared/types.ts";
import { useMe } from "./api.ts";
import { sync, useOnline, usePendingCount } from "./offline.ts";
import { Auth } from "./pages/Auth.tsx";
import { Classes, ClassPage } from "./pages/Classes.tsx";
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
  { to: "/classes", label: "Classes", icon: Users },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
];

/** Tells the learner about missing connection and unsent answers, and keeps trying to send them. */
function SyncStatus({ user }: { user: User }) {
  const online = useOnline();
  const pending = usePendingCount(user.id);
  useEffect(() => {
    if (!online) return;
    void sync(user.id);
    const timer = setInterval(() => void sync(user.id), 20_000);
    return () => clearInterval(timer);
  }, [online, user.id]);
  const answers = `${pending} ${pending === 1 ? "answer" : "answers"}`;
  return (
    <p className={online ? "sr-only" : "offline"} role="status">
      {!online && (pending ? `You're offline. ${answers} saved on this device and sent when you're back online.` : "You're offline. You can keep learning the words you've loaded.")}
    </p>
  );
}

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
          {NAV.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === "/"}><Icon aria-hidden /><span>{label}</span></NavLink>)}
        </nav>
      </header>
      <SyncStatus user={me.data} />
      <main id="main" tabIndex={-1}>
        <ErrorBoundary key={pathname}>
          <Routes>
            <Route path="/" element={<Home user={me.data} />} />
            <Route path="/learn" element={<Learn user={me.data} />} />
            <Route path="/quiz" element={<QuizPage />} />
            <Route path="/words" element={<Words />} />
            <Route path="/classes" element={<Classes user={me.data} />} />
            <Route path="/classes/:id" element={<ClassPage />} />
            <Route path="/settings" element={<Settings user={me.data} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
    </>
  );
}
