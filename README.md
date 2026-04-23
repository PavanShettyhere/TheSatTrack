# TheSatTrack

A production-grade, real-time satellite tracking website with a cinematic 3D Earth, compressed satellite altitude levels, 2D map, and table views. Uses live TLE data from CelesTrak and SGP4/SDP4 orbital propagation.

---

## Features

- **Live TLE Data** — Fetches real Two-Line Element sets from CelesTrak (active satellites, visual satellites, stations)
- **SGP4/SDP4 Propagation** — satellite.js library for accurate real-time orbital position calculation
- **3D WebGL Globe** — Three.js rendered Earth with procedural continents, clouds, night lights, star field, and atmosphere
- **Satellite Altitude Levels** — LEO / MEO / GEO / HEO shells keep every orbital layer readable around Earth
- **2D Mercator Map** — Ground tracks, position overlay, lat/lon grid
- **Table View** — Sortable list of all tracked objects with live position data
- **Orbit Classification** — LEO / MEO / GEO / HEO / Other based on altitude and eccentricity
- **Debris Filtering** — Toggle debris/rocket bodies separately from payloads
- **Satellite Search** — Search by name or NORAD ID with instant results
- **Click to Select** — Click any dot to see full orbital elements + ground track
- **Real-time Metrics** — UTC clock, altitude distribution chart, operator breakdown
- **~60fps Animation** — Positions update every second, smooth rendering

---

## File Structure

```
satellite-tracker/
├── index.html          Main application
├── css/
│   └── style.css       All styles
├── js/
│   ├── app.js          Core application logic
│   └── satellite.min.js  satellite.js library (SGP4/SDP4)
└── README.md
```

---

## Deployment Options

### Option 1: Static Hosting (Simplest)
Drop all files onto any static host:
- **Netlify** — drag & drop the folder at netlify.com/drop
- **Vercel** — `vercel --prod` from the folder
- **GitHub Pages** — push to a repo, enable Pages
- **Cloudflare Pages** — connect repo or drag & drop

### Option 2: Local Development
```bash
npm install
npm start
```
Then open: http://localhost:3001

The Node server serves the static app and exposes cached TLE proxy routes like `/tle/active`. This is the recommended way to run the tracker because CelesTrak asks clients not to repeatedly download the same GP data more often than every two hours.

### Option 3: NGINX
```nginx
server {
    listen 80;
    server_name yourdomain.com;
    root /var/www/satellite-tracker;
    index index.html;
    
    # Enable CORS for TLE fetch
    add_header Access-Control-Allow-Origin *;
    
    location / {
        try_files $uri $uri/ =404;
    }
    
    # Cache static assets
    location ~* \.(js|css)$ {
        expires 1h;
        add_header Cache-Control "public";
    }
    
    # Don't cache the main page (live data)
    location = /index.html {
        expires -1;
    }
}
```

### Option 4: Docker
```dockerfile
FROM nginx:alpine
COPY . /usr/share/nginx/html
EXPOSE 80
```
```bash
docker build -t orbital-tracker .
docker run -p 8080:80 orbital-tracker
```

---

## TLE Data Sources

The app tries the following in order:
1. **Same-origin cached proxy** - `/tle/active`, `/tle/analyst`, and major debris groups
2. **CelesTrak GP direct** - `celestrak.org/NORAD/elements/gp.php?GROUP=ACTIVE&FORMAT=tle`
3. **Built-in sample TLE database** - 50+ real satellites hardcoded as an offline fallback

The live catalog pulls `ACTIVE`, `STARLINK`, `ONEWEB`, `ANALYST`, major debris groups, GNSS groups, Earth-observation groups, science missions, amateur satellites, `STATIONS`, and `VISUAL`, then deduplicates by NORAD ID before rendering.

---

## Browser Requirements

- WebGL support (all modern browsers)
- Tested: Chrome 90+, Firefox 88+, Safari 14+, Edge 90+
- Mobile: Works on iOS Safari, Chrome Android (panels hidden on small screens)

---

## Controls

| Action | Control |
|--------|---------|
| Rotate globe | Click + drag |
| Zoom | Scroll wheel / pinch |
| Select satellite | Click on dot |
| Reset view | "RESET" button |
| Toggle auto-rotate | "AUTO" button |
| Switch view | 3D / 2D / TABLE buttons |

---

## Satellite Data

- **Active satellites** (~2,000-4,000 objects live from CelesTrak)
- **Visual** (~200 brightest/largest objects)
- **ISS, Tiangong, Hubble** pre-highlighted in notable list
- **Starlink, OneWeb, GPS, GLONASS, Galileo, BeiDou** constellation support
- Debris objects from major fragmentation events (Cosmos 1408, Fengyun-1C, Iridium 33)

---

## License

MIT — free to use, modify, deploy commercially.
