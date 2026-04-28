import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useAuthStore } from '../stores/authStore';
import { loginWithGithub } from '../api/auth';
import Button from '../components/ui/Button';

export default function LoginPage() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const navigate = useNavigate();

  useEffect(() => { document.title = 'Sign in — DevQuest'; }, []);
  useEffect(() => { if (isAuthenticated) navigate('/dashboard', { replace: true }); }, [isAuthenticated, navigate]);

  return (
    <div className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-4 bg-surface relative overflow-hidden">
      {/* Floating background shapes */}
      {[
        { x: '10%', y: '20%', color: 'bg-brand', delay: 0 },
        { x: '80%', y: '10%', color: 'bg-black', delay: 0.2 },
        { x: '70%', y: '70%', color: 'bg-white', delay: 0.4 },
        { x: '15%', y: '75%', color: 'bg-black', delay: 0.6 },
      ].map((shape, i) => (
        <motion.div
          key={i}
          className={`absolute h-16 w-16 rounded-[12px] border-2 border-black opacity-20 ${shape.color}`}
          style={{ left: shape.x, top: shape.y }}
          animate={{ y: [0, -12, 0], rotate: [0, 10, 0] }}
          transition={{ repeat: Infinity, duration: 4 + i, delay: shape.delay, ease: 'easeInOut' }}
        />
      ))}

      <motion.div
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="w-full max-w-sm relative z-10"
      >
        <div className="bg-white border-[3px] border-black rounded-[12px] neo-shadow p-8 text-center">
          <div className="h-14 w-14 rounded-[12px] border-2 border-black bg-brand neo-shadow flex items-center justify-center mx-auto mb-5">
            <svg viewBox="0 0 20 20" className="h-8 w-8 fill-white">
              <path d="M10 2L3 7v6l7 5 7-5V7L10 2z" />
            </svg>
          </div>
          <h1 className="text-2xl font-black text-black font-display mb-1">Sign in to DevQuest</h1>
          <p className="text-sm text-gray-500 font-body mb-8">Contribute to open-source, earn points,<br />climb the leaderboard.</p>
          <Button variant="primary" size="lg" onClick={loginWithGithub} className="w-full">
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
              <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
            </svg>
            Continue with GitHub
          </Button>
        </div>
        <p className="text-center text-xs text-gray-400 mt-4 font-body">By signing in, you agree to the platform terms.</p>
      </motion.div>
    </div>
  );
}
