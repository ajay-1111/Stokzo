// Fetches what a screen needs, then draws it. Keeps the last figures on show while newer ones arrive.
import { useEffect, useState } from 'react';
import { S, refresh, useStore } from '../lib/store.js';

/** Make a screen from two parts: `get` fetches its figures, and `View` draws them. */
export const loaded = (get, View) => function Loaded() {
  const { tick } = useStore(), [now, set] = useState({});
  useEffect(() => { let here = true; get().then(data => { if (here) { S.data = data; set({ data }); } }, error => here && set(old => ({ data: S.online ? undefined : old.data, error }))); return () => { here = false; }; }, [tick]);
  if (now.error && !now.data) return <div className="panel"><p>{now.error.message}</p><button type="button" data-act="reload" onClick={refresh}>Try again</button></div>;
  return now.data ? <View {...now.data} /> : <p className="muted">Loading</p>;
};
