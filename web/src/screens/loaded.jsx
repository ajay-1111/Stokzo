// Fetches what a screen needs, then draws it. Keeps the last figures on show while newer ones arrive.
import { useEffect, useState } from 'react';
import { S, rank, refresh, useStore } from '../lib/store.js';
import { TabBar, Top } from '../ui/controls.jsx';

/** Make a screen from two parts: `get` fetches its figures, and `View` draws them. */
export const loaded = (get, View) => function Loaded() {
  const { tick } = useStore(), [now, set] = useState({});
  useEffect(() => { let here = true; get().then(data => { if (here) { S.data = data; set({ data }); } }, error => here && set(old => ({ data: S.online ? undefined : old.data, error }))); return () => { here = false; }; }, [tick]);
  if (now.error && !now.data) return <div className="panel"><p>{now.error.message}</p><button type="button" data-act="reload" onClick={refresh}>Try again</button></div>;
  return now.data ? <View {...now.data} /> : <p className="muted">Loading</p>;
};
/** A screen in parts, each with its own figures. parts: [[key, title, component, lowest rank]]. Parts somebody may not see are left out. */
export const parted = ({ title, pic, line, parts, extra }) => function Parted() {
  useStore(); const mine = parts.filter(p => rank(S.me.user) >= (p[3] ?? 1)), at = mine.find(p => p[0] === S.tab) ?? mine[0], Part = at[2];
  return <><Top title={title} pic={pic} line={typeof line === 'function' ? line() : line}>{extra?.()}</Top><TabBar parts={mine} at={at[0]} /><Part key={at[0]} /></>;
};
