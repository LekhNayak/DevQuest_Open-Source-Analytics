export default function Footer() {
  return (
    <footer className="bg-black text-white border-t-2 border-black mt-16">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div>
          <span className="text-xl font-black font-display">DevQuest</span>
          <p className="text-gray-400 text-xs mt-1 font-body">Open-source contribution discovery platform.</p>
        </div>
        <div className="flex items-center gap-6 text-sm font-bold text-gray-300">
          <a href="https://github.com" target="_blank" rel="noreferrer" className="hover:text-white transition-colors">GitHub</a>
          <span className="text-gray-600">·</span>
          <span className="text-gray-400 text-xs font-normal">React · TypeScript · Node.js</span>
        </div>
        <p className="text-xs text-gray-500 font-body">© {new Date().getFullYear()} DevQuest</p>
      </div>
    </footer>
  );
}
