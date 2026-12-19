import React from 'react';
import ReactDOM from 'react-dom/client';
import { createGame } from '@hex/shared';
import './index.css';

const preview = createGame({
  players: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }],
  seed: 42,
});

function App() {
  return (
    <main className="p-6 font-sans">
      <h1 className="text-2xl font-bold">Hex Settlers</h1>
      <p className="text-slate-600">Board preview: {preview.board.hexes.length} hexes (UI coming soon).</p>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
