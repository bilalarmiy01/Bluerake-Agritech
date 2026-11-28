import React, { useEffect, useState } from 'react';

/**
 * A farm photo from Unsplash, fixed behind every screen. Pages and cards on top of it are
 * translucent (see the "page background" block in index.css), so it shows through; the photo
 * itself is lightly blurred and veiled so dark text stays easy to read.
 *
 * With VITE_UNSPLASH_ACCESS_KEY set, a photo is searched on Unsplash. Without it, one of the
 * photos below is used, so the background works out of the box.
 */

interface Photo {
  url: string;
  credit?: { name: string; link: string };
}

const UNSPLASH_KEY = import.meta.env.VITE_UNSPLASH_ACCESS_KEY as string | undefined;
const STORAGE_KEY = 'bluerake.background';
const UTM = 'utm_source=bluerake_agritech&utm_medium=referral';

const SEARCHES = [
  'maize field africa',
  'smallholder farm ghana',
  'west africa agriculture',
  'cassava farm',
  'green cropland rows',
  'farmland aerial',
];

const photoUrl = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1920&q=75`;

const FALLBACK_PHOTOS: Photo[] = [
  '1500382017468-9049fed747ef', // field at sunset
  '1625246333195-78d9c38ad449', // young maize rows
  '1592982537447-7440770cbfc9', // seedlings in pots
  '1500937386664-56d1dfef3854', // wheat field
  '1523348837708-15d4a09cfac2', // green crops from above
].map((id) => ({ url: photoUrl(id) }));

async function searchUnsplash(key: string): Promise<Photo | null> {
  const query = SEARCHES[Math.floor(Math.random() * SEARCHES.length)];
  const res = await fetch(
    `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=20&orientation=landscape`,
    { headers: { Authorization: `Client-ID ${key}` } },
  );
  if (!res.ok) throw new Error(`Unsplash answered ${res.status}`);
  const data = await res.json();
  const results: any[] = data.results ?? [];
  if (!results.length) return null;
  const pick = results[Math.floor(Math.random() * results.length)];
  return {
    url: pick.urls.regular,
    credit: { name: pick.user.name, link: `${pick.user.links.html}?${UTM}` },
  };
}

function remembered(): Photo | null {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    return null;
  }
}

async function choosePhoto(): Promise<Photo> {
  // One photo per visit, so moving between screens doesn't change it or spend Unsplash requests.
  const saved = remembered();
  if (saved) return saved;

  let photo: Photo | null = null;
  if (UNSPLASH_KEY) {
    try {
      photo = await searchUnsplash(UNSPLASH_KEY);
    } catch (err) {
      console.warn('Background: Unsplash search failed, using a built-in photo.', err);
    }
  }
  photo ??= FALLBACK_PHOTOS[Math.floor(Math.random() * FALLBACK_PHOTOS.length)];

  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(photo));
  } catch {
    /* storage unavailable: the photo just won't be remembered */
  }
  return photo;
}

const PageBackground: React.FC = () => {
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    choosePhoto().then((p) => {
      if (cancelled) return;
      // Fade in only once the picture is ready, so the page never flashes half-painted.
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        setPhoto(p);
        setLoaded(true);
      };
      img.onerror = () => {
        // A remembered photo that no longer loads shouldn't stick around.
        try {
          sessionStorage.removeItem(STORAGE_KEY);
        } catch {
          /* ignore */
        }
      };
      img.src = p.url;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-emerald-50">
        {photo && (
          <div
            className="background-drift absolute inset-0 bg-cover bg-center"
            style={{
              backgroundImage: `url('${photo.url}')`,
              // A little blur; the scale in .background-drift hides the soft edges blurring leaves.
              filter: 'blur(4px)',
              opacity: loaded ? 1 : 0,
              transition: 'opacity 900ms var(--ease-smooth)',
            }}
          />
        )}
        {/* Veil: keeps the photo visible but pale enough for dark text */}
        <div className="absolute inset-0 bg-gradient-to-br from-green-50/70 via-white/55 to-emerald-100/70" />
      </div>

      {photo && (
        <p className="pointer-events-auto fixed bottom-1 left-2 z-[5] rounded bg-white/70 px-2 py-0.5 text-[10px] text-gray-600 print:hidden">
          {photo.credit ? (
            <>
              Photo by{' '}
              <a className="underline" href={photo.credit.link} target="_blank" rel="noopener noreferrer">
                {photo.credit.name}
              </a>{' '}
              on{' '}
            </>
          ) : (
            <>Photo on </>
          )}
          <a className="underline" href={`https://unsplash.com/?${UTM}`} target="_blank" rel="noopener noreferrer">
            Unsplash
          </a>
        </p>
      )}
    </>
  );
};

export default PageBackground;
