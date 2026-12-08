import { useEffect, useRef, useState } from 'preact/hooks';
import { byDate, type FavouriteGroup } from '../api/feed';
import type { FavouritesLayout, Video } from '../types';
import { VideoCard, type LaterState, type Slot } from './VideoCard';

const PAGE = 48;

// Which sections are folded is per-device layout, so it lives in localStorage and is not synced.
const COLLAPSED_KEY = 'tailor.collapsed';
type SectionId = 'favourites' | 'other';

function readCollapsed(): Set<SectionId> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is SectionId => x === 'favourites' || x === 'other') : []);
  } catch {
    return new Set();
  }
}

function useCollapsed() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = (id: SectionId) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        // private mode etc.: folding still works, it just isn't remembered
      }
      return next;
    });
  return [collapsed, toggle] as const;
}

function SectionHeading({ id, title, open, onToggle }: { id: SectionId; title: string; open: boolean; onToggle: () => void }) {
  return (
    <h2>
      <button class="section-toggle" aria-expanded={open} aria-controls={`section-${id}`} onClick={onToggle}>
        <svg class="ico chevron" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
        {title}
      </button>
    </h2>
  );
}

interface Props {
  groups: FavouriteGroup[];
  layout: FavouritesLayout;
  videos: Video[];
  onAdd: (v: Video) => void;
  laterTitle?: string;
  secondaryTitle?: string;
  quick: Record<Slot, Record<string, LaterState>>;
  onLater: (v: Video, where: 'top' | 'bottom', slot: Slot) => void;
  onOpenSettings: () => void;
}

export function Feed({ groups, layout, videos: all, onAdd, laterTitle, secondaryTitle, quick, onLater, onOpenSettings }: Props) {
  // Videos already shown in Favourites above; older ones from those channels stay here.
  const shown = new Set(groups.flatMap((g) => g.videos.map((v) => v.id)));
  const videos = all.filter((v) => !shown.has(v.id));
  const laterProps = (v: Video) => ({
    laterTitle,
    laterState: quick.later[v.id],
    secondaryTitle,
    secondaryState: quick.secondary[v.id],
    onLater,
  });
  const [visible, setVisible] = useState(PAGE);
  const sentinel = useRef<HTMLDivElement>(null);
  const [collapsed, toggle] = useCollapsed();
  const favsOpen = !collapsed.has('favourites');
  const otherOpen = !collapsed.has('other');

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible((n) => n + PAGE);
      },
      { rootMargin: '600px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [videos.length > visible, otherOpen]);

  return (
    <main>
      <section>
        <SectionHeading id="favourites" title="Favourites" open={favsOpen} onToggle={() => toggle('favourites')} />
        <div id="section-favourites" hidden={!favsOpen}>
          {groups.length === 0 ? (
            <p class="empty">
              No favourites yet.{' '}
              <button class="link" onClick={onOpenSettings}>
                Pick favourite channels
              </button>
            </p>
          ) : layout === 'date' ? (
            <div class="grid">
              {byDate(groups).map((v) => (
                <VideoCard key={v.id} video={v} onAdd={onAdd} {...laterProps(v)} />
              ))}
            </div>
          ) : (
            groups.map((g) => (
              <div class="group" key={g.channel.id}>
                <h3>
                  {g.channel.thumb && <img src={g.channel.thumb} alt="" />}
                  <a href={`https://www.youtube.com/channel/${g.channel.id}`} target="_blank" rel="noopener">
                    {g.channel.title}
                  </a>
                </h3>
                <div class="grid">
                  {g.videos.map((v) => (
                    <VideoCard key={v.id} video={v} compact onAdd={onAdd} {...laterProps(v)} />
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section>
        <SectionHeading id="other" title="Other" open={otherOpen} onToggle={() => toggle('other')} />
        <div id="section-other" hidden={!otherOpen}>
          {videos.length === 0 ? (
            <p class="empty">
              {all.length === 0
                ? 'Nothing here yet. Sign in and refresh to load your subscriptions.'
                : 'Every recent video is already shown in Favourites.'}
            </p>
          ) : (
            <div class="grid">
              {videos.slice(0, visible).map((v) => (
                <VideoCard key={v.id} video={v} onAdd={onAdd} {...laterProps(v)} />
              ))}
            </div>
          )}
          {/* No sentinel while folded, so infinite scroll doesn't page in videos nobody can see. */}
          {otherOpen && videos.length > visible && <div ref={sentinel} class="sentinel" />}
        </div>
      </section>
    </main>
  );
}
