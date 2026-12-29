// Keeps a copy of the app on the device so it opens without internet
const CACHE = "savings-v2";
const APP = ["./", "index.html", "style.css", "script.js", "auth.js",
    "model/model.json", "model/metadata.json", "model/weights.bin",
    "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js",
    "https://cdn.jsdelivr.net/npm/@teachablemachine/image@0.8.5/dist/teachablemachine-image.min.js"];
const MEDIA = ["success.mp3", "wallpaper.mp4", "night.mp4"];

self.addEventListener("install", event => {
    event.waitUntil(caches.open(CACHE).then(async cache => {
        await cache.addAll(APP);
        await Promise.allSettled(MEDIA.map(file => cache.add(file)));
        await self.skipWaiting();
    }));
});

self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
    const request = event.request;
    const url = new URL(request.url);
    if (request.method !== "GET") return;
    if (url.origin !== location.origin && !["cdn.jsdelivr.net", "fonts.googleapis.com", "fonts.gstatic.com"].includes(url.hostname)) return;
    event.respondWith(respond(request, url));
});

async function respond(request, url) {
    const cache = await caches.open(CACHE);
    // your code files: newest copy when online, saved copy when offline
    if (request.mode === "navigate" || /\.(html|js|css)$/.test(url.pathname) && url.origin === location.origin) {
        try {
            const fresh = await fetch(request, { signal: AbortSignal.timeout(4000) });
            if (fresh.ok) await cache.put(request, fresh.clone());
            return fresh;
        } catch (error) {
            return (await cache.match(request, { ignoreSearch: true })) || cache.match("index.html");
        }
    }
    const saved = await cache.match(request.url);
    if (!saved) {
        const fresh = await fetch(request);
        if (url.hostname.startsWith("fonts.")) await cache.put(request, fresh.clone());
        return fresh;
    }
    // videos and sound ask for parts of a file
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.get("range") || "");
    if (!range) return saved;
    const blob = await saved.blob();
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), blob.size - 1) : blob.size - 1;
    return new Response(blob.slice(start, end + 1), {
        status: 206,
        headers: {
            "Content-Type": saved.headers.get("Content-Type") || "",
            "Content-Range": `bytes ${start}-${end}/${blob.size}`,
            "Content-Length": String(end - start + 1)
        }
    });
}
