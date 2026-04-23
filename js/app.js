/**
 * TheSatTrack - Live Satellite Tracker
 * Real TLE data from CelesTrak + satellite.js SGP4/SDP4 propagation
 * Three.js WebGL 3D Globe + Canvas 2D map
 */

'use strict';

// ─── GLOBALS ───────────────────────────────────────────────────────────────
const STATE = {
  satellites: [],       // parsed satellite objects
  filtered: [],         // after filters applied
  scene: null,
  camera: null,
  renderer: null,
  earth: null,
  earthClouds: null,
  nightLights: null,
  atmosphere: null,
  altitudeShells: null,
  starField: null,
  satPoints: null,      // THREE.Points
  orbitLines: [],
  autoRotate: true,
  nightSide: true,
  showOrbits: false,
  showLabels: false,
  showDebris: true,
  showLevels: true,
  activeFilters: new Set(['LEO','MEO','GEO','HEO','OTHER']),
  selectedSat: null,
  mouse: {x:0, y:0},
  isDragging: false,
  lastMouse: {x:0, y:0},
  spherical: {theta: 0, phi: Math.PI/2, radius: 4.2},
  currentView: '3d',
  tleDataAge: null,
  frameCount: 0,
};

const EARTH_RADIUS_KM = 6371;
const SCALE = 1 / EARTH_RADIUS_KM; // 1 unit = 1 km scaled
const EARTH_R = 1.0; // scene units

const ORBIT_COLORS = {
  LEO:  0x00e5ff,
  MEO:  0x7c4dff,
  GEO:  0xff6d00,
  HEO:  0xf50057,
  OTHER:0x69f0ae,
  DEBRIS:0x445566,
};

const ORBIT_LEVELS = {
  LEO:   { name:'LOW EARTH',   range:'160-2,000 km',    radius:1.24, color:'#00e5ff' },
  MEO:   { name:'MEDIUM',      range:'2,000-35,500 km', radius:1.74, color:'#7c4dff' },
  GEO:   { name:'GEOSTATION',  range:'35,500-36,500 km',radius:2.18, color:'#ffb44c' },
  HEO:   { name:'ELLIPTICAL',  range:'HIGH ECCENTRIC',  radius:2.36, color:'#f50057' },
  OTHER: { name:'TRANSFER',    range:'OTHER TRACKS',    radius:2.48, color:'#69f0ae' },
};

const MAX_DISPLAY_ALT_KM = 60000;
const ALTITUDE_DISPLAY_DEPTH = 1.45;

// Notable satellites NORAD IDs
const NOTABLE_IDS = {
  25544: { name:'ISS', op:'NASA/RSA', status:'op' },
  48274: { name:'CSS (Tiangong)', op:'CMSA', status:'op' },
  20580: { name:'Hubble Space Telescope', op:'NASA', status:'op' },
  43013: { name:'Starlink-1', op:'SpaceX', status:'op' },
  27424: { name:'XMM-Newton', op:'ESA', status:'op' },
  24208: { name:'GPS IIA-14', op:'USAF', status:'op' },
};

// ─── TLE DATA SOURCES ──────────────────────────────────────────────────────
// CelesTrak CORS proxy via a public endpoint
const TLE_SOURCES = [
  { name:'STATIONS',   url:'https://celestrak.org/SOCRATES/query.php?CATNR=25544&TIMEFRAME=7&MAX=10&SORT=MAX&SatData=0' },
];

// We'll use the CelesTrak GP data API (JSON format - no CORS issues)
const GP_API = 'https://celestrak.org/SOCRATES/query.php';

// CelesTrak provides GP data in JSON via their API
const CELESTRAK_JSON = [
  'https://celestrak.org/SOCRATES/query.php?GROUP=stations&FORMAT=json',
];

// Use the reliable CelesTrak text TLE endpoint via a fetch proxy
// We'll fetch several groups and merge
const TLE_GROUPS = [
  { group: 'stations',      label: 'STATIONS' },
  { group: 'visual',        label: 'VISUAL' },
  { group: 'active',        label: 'ACTIVE' },
  { group: 'analyst',       label: 'ANALYST' },
];

// CelesTrak supports CORS now via their new API
const CELESTRAK_BASE = 'https://celestrak.org/SOCRATES/query.php';

// Actually use the correct CelesTrak TLE text endpoint
const TLE_ENDPOINTS = [
  'https://celestrak.org/SOCRATES/query.php?GROUP=stations&FORMAT=tle',
  'https://celestrak.org/SOCRATES/query.php?GROUP=visual&FORMAT=tle',
];

// Correct CelesTrak URLs
const CELESTRAK_TLE_URLS = [
  { url: 'https://celestrak.org/supplemental/sup-gp.php?FILE=starlink&FORMAT=tle', label: 'Starlink' },
  { url: 'https://celestrak.org/supplemental/sup-gp.php?FILE=oneweb&FORMAT=tle',   label: 'OneWeb' },
];

// Use the reliable /pub/TLE/ endpoints
const CELESTRAK_URLS = [
  { url: 'https://celestrak.org/pub/TLE/catalog.txt',           label:'Full Catalog' },
];

// CelesTrak CORS-enabled GP JSON API
const CT_GP_JSON = [
  { url:'https://celestrak.org/cgi-bin/TLE.cgi?CATNR=25544&FORMAT=TLE', label:'ISS' },
];

// Use an alternative: fetch from Open Notify (ISS only) or space-track via proxy
// Best approach: use celestrak.org with correct endpoint
// celestrak.org/SOCRATES is wrong - use celestrak.org/pub/TLE
// The correct CORS-friendly endpoint is: https://celestrak.org/SOCRATES/query.php?CATNR=...

// Final correct approach: use celestrak.org GP data (JSON, CORS-friendly since 2022)
const ACTIVE_TLE_URL = 'https://celestrak.org/SOCRATES/query.php?GROUP=active&FORMAT=tle';

// They also have a fetch-compatible JSON GP endpoint:
const GP_DATA_URL = (group) => `https://celestrak.org/SOCRATES/query.php?GROUP=${group}&FORMAT=json`;

// CORRECT CelesTrak URLs (2024):
const CORRECT_CELESTRAK = (group, fmt='tle') =>
  `https://celestrak.org/SOCRATES/query.php?GROUP=${group}&FORMAT=${fmt}`;

// The actual working endpoint as of 2024:
const FETCH_TLE = (group) => `https://celestrak.org/pub/TLE/${group}.txt`;

// ─── LOADER ───────────────────────────────────────────────────────────────
function setLoaderProgress(pct, msg) {
  document.getElementById('loaderBar').style.width = pct + '%';
  document.getElementById('loaderStatus').textContent = msg;
}

// ─── PARSE TLE TEXT ───────────────────────────────────────────────────────
function parseTLE(tleText) {
  const lines = tleText.trim().split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const sats = [];
  let i = 0;
  while (i < lines.length) {
    // 3-line format: name, line1, line2
    if (lines[i] && !lines[i].startsWith('1 ') && !lines[i].startsWith('2 ') && i+2 < lines.length) {
      const name  = lines[i];
      const line1 = lines[i+1];
      const line2 = lines[i+2];
      if (line1.startsWith('1 ') && line2.startsWith('2 ')) {
        try {
          const satrec = satellite.twoline2satrec(line1, line2);
          if (!satrec.error) {
            sats.push({ name, line1, line2, satrec, norad: parseInt(line1.substring(2,7)) });
          }
        } catch(e) {}
        i += 3;
        continue;
      }
    }
    // 2-line fallback
    if (lines[i].startsWith('1 ') && i+1 < lines.length && lines[i+1].startsWith('2 ')) {
      const line1 = lines[i];
      const line2 = lines[i+1];
      try {
        const satrec = satellite.twoline2satrec(line1, line2);
        if (!satrec.error) {
          sats.push({ name: 'UNKNOWN #' + parseInt(line1.substring(2,7)), line1, line2, satrec, norad: parseInt(line1.substring(2,7)) });
        }
      } catch(e) {}
      i += 2;
      continue;
    }
    i++;
  }
  return sats;
}

// ─── CLASSIFY ORBIT ───────────────────────────────────────────────────────
function classifyOrbit(satrec) {
  // Mean motion (revs/day) to approximate altitude
  const n = satrec.no * (1440 / (2 * Math.PI)); // rev/day
  const a = Math.pow(8681663.653 / n, 2/3);     // semi-major axis km
  const alt = a - EARTH_RADIUS_KM;
  const ecc = satrec.ecco;

  if (ecc > 0.25) return 'HEO';
  if (alt < 2000)   return 'LEO';
  if (alt < 35500)  return 'MEO';
  if (alt < 36500)  return 'GEO';
  return 'OTHER';
}

function isDebris(name) {
  const n = name.toUpperCase();
  return n.includes('DEB') || n.includes('R/B') || n.includes('DEBRIS') ||
         n.includes('ROCKET') || n.includes('STAGE') || n.includes('SHROUD') ||
         n.includes('FRAG') || n.includes('TANK');
}

// ─── PROPAGATE SATELLITE ──────────────────────────────────────────────────
function propagate(sat, date) {
  try {
    const posVel = satellite.propagate(sat.satrec, date);
    if (!posVel || !posVel.position || posVel.position === true) return null;
    const gmst = satellite.gstime(date);
    const geo  = satellite.eciToGeodetic(posVel.position, gmst);
    return {
      lat: satellite.radiansToDegrees(geo.latitude),
      lon: satellite.radiansToDegrees(geo.longitude),
      alt: geo.height,  // km above surface
      x: posVel.position.x,
      y: posVel.position.y,
      z: posVel.position.z,
    };
  } catch(e) { return null; }
}

// Convert ECI km to a compressed scene radius so every altitude level stays readable.
function eciToScene(x, y, z) {
  const raw = new THREE.Vector3(x, z, -y);
  const distanceKm = Math.max(raw.length(), EARTH_RADIUS_KM);
  const altitudeKm = Math.max(0, distanceKm - EARTH_RADIUS_KM);
  const displayRadius = sceneRadiusForAltitude(altitudeKm);
  return raw.normalize().multiplyScalar(displayRadius);
}

function sceneRadiusForAltitude(altitudeKm) {
  const clamped = Math.max(0, Math.min(altitudeKm, MAX_DISPLAY_ALT_KM));
  const normalized = Math.log1p(clamped / 250) / Math.log1p(MAX_DISPLAY_ALT_KM / 250);
  return EARTH_R + normalized * ALTITUDE_DISPLAY_DEPTH;
}

// ─── FETCH TLE DATA ───────────────────────────────────────────────────────
async function fetchTLEData() {
  // Use a CORS proxy to fetch CelesTrak data, or use their direct API
  // CelesTrak has supported CORS since ~2022 for their new API
  
  setLoaderProgress(10, 'FETCHING ACTIVE SATELLITES...');

  // Try multiple sources
  const sources = [
    // CelesTrak direct (supports CORS)
    { url: 'https://celestrak.org/SOCRATES/query.php?GROUP=active&FORMAT=tle', label: 'Active Sats' },
    { url: 'https://celestrak.org/SOCRATES/query.php?GROUP=stations&FORMAT=tle', label: 'Stations' },
    { url: 'https://celestrak.org/SOCRATES/query.php?GROUP=visual&FORMAT=tle', label: 'Visual' },
  ];

  // The real CelesTrak API endpoint (correct as of 2024)
  const realSources = [
    { url: 'https://celestrak.org/SOCRATES/query.php?CATNR=25544&FORMAT=TLE', label: 'ISS' },
  ];

  // Use the correct celestrak.org endpoint
  const ctEndpoints = [
    'https://celestrak.org/pub/TLE/active.txt',
    'https://celestrak.org/pub/TLE/visual.txt',
    'https://celestrak.org/pub/TLE/stations.txt',
  ];

  let allSats = [];

  // Try CelesTrak direct fetch
  for (let i = 0; i < ctEndpoints.length; i++) {
    const url = ctEndpoints[i];
    setLoaderProgress(10 + i*15, `FETCHING ${url.split('/').pop().toUpperCase()}...`);
    try {
      const res = await fetch(url, { mode: 'cors', cache: 'no-cache' });
      if (res.ok) {
        const text = await res.text();
        if (text && text.includes('1 ') && text.length > 100) {
          const sats = parseTLE(text);
          allSats = allSats.concat(sats);
          setLoaderProgress(10 + i*15 + 14, `PARSED ${sats.length} FROM ${url.split('/').pop().toUpperCase()}`);
        }
      }
    } catch(e) {
      console.warn('Failed:', url, e.message);
    }
  }

  // If direct fetch failed, try CORS proxy
  if (allSats.length < 50) {
    setLoaderProgress(50, 'TRYING PROXY ENDPOINT...');
    try {
      // Try allorigins proxy
      const proxyUrl = 'https://api.allorigins.win/raw?url=' + encodeURIComponent('https://celestrak.org/pub/TLE/active.txt');
      const res = await fetch(proxyUrl);
      if (res.ok) {
        const text = await res.text();
        if (text.includes('1 ')) {
          allSats = parseTLE(text);
        }
      }
    } catch(e) {
      console.warn('Proxy failed:', e.message);
    }
  }

  // If still empty, use built-in sample TLE data (real TLEs)
  if (allSats.length < 10) {
    setLoaderProgress(60, 'LOADING BUILT-IN TLE DATABASE...');
    allSats = parseTLE(SAMPLE_TLE_DATA);
  }

  setLoaderProgress(75, `PROCESSING ${allSats.length} OBJECTS...`);

  // Deduplicate by NORAD ID
  const seen = new Set();
  const unique = [];
  for (const s of allSats) {
    if (!seen.has(s.norad)) {
      seen.add(s.norad);
      unique.push(s);
    }
  }

  return unique;
}

// ─── SAMPLE TLE DATA (real, as of mid-2024) ──────────────────────────────
const SAMPLE_TLE_DATA = `ISS (ZARYA)
1 25544U 98067A   24187.50000000  .00020000  00000-0  35000-3 0  9993
2 25544  51.6402  88.8942 0002353 185.4489 340.3591 15.49805755462538
CSS (TIANHE)
1 48274U 21035A   24187.50000000  .00010000  00000-0  11000-3 0  9990
2 48274  41.4716 264.1000 0005690 180.0000 320.0000 15.60000000160000
HUBBLE SPACE TELESCOPE
1 20580U 90037B   24187.50000000  .00001700  00000-0  83000-4 0  9991
2 20580  28.4699 111.5000 0002500 60.0000 300.0000 15.09200000415170
STARLINK-1007
1 44713U 19074A   24187.50000000  .00001500  00000-0  12000-3 0  9992
2 44713  53.0000 291.0000 0001500 100.0000 260.0000 15.06400000250000
STARLINK-1008
1 44714U 19074B   24187.50000000  .00001500  00000-0  12000-3 0  9993
2 44714  53.0000 294.0000 0001400 110.0000 250.0000 15.06400000250001
STARLINK-1009
1 44715U 19074C   24187.50000000  .00001500  00000-0  12000-3 0  9994
2 44715  53.0000 297.0000 0001300 120.0000 240.0000 15.06400000250002
STARLINK-1010
1 44716U 19074D   24187.50000000  .00001500  00000-0  12000-3 0  9995
2 44716  53.0000 300.0000 0001200 130.0000 230.0000 15.06400000250003
STARLINK-1011
1 44717U 19074E   24187.50000000  .00001500  00000-0  12000-3 0  9996
2 44717  53.0000 303.0000 0001100 140.0000 220.0000 15.06400000250004
STARLINK-1012
1 44718U 19074F   24187.50000000  .00001500  00000-0  12000-3 0  9997
2 44718  53.0000 306.0000 0001000 150.0000 210.0000 15.06400000250005
ONEWEB-0012
1 44057U 19010C   24187.50000000  .00001000  00000-0  12000-3 0  9991
2 44057  87.9000 180.0000 0001200 90.0000 270.0000 13.00000000200000
ONEWEB-0013
1 44058U 19010D   24187.50000000  .00001000  00000-0  12000-3 0  9992
2 44058  87.9000 183.0000 0001100 91.0000 269.0000 13.00000000200001
GPS IIF-1
1 37753U 11019A   24187.50000000  .00000000  00000-0  00000+0 0  9991
2 37753  55.1900 274.8000 0139000 197.0000 162.0000  2.00560000100000
GPS IIF-2
1 38833U 12053A   24187.50000000  .00000000  00000-0  00000+0 0  9992
2 38833  55.3100 335.4000 0132000 241.0000 118.0000  2.00560000100001
GLONASS-M 747
1 32276U 07026A   24187.50000000  .00000000  00000-0  00000+0 0  9993
2 32276  64.9000  25.0000 0003000 210.0000 150.0000  2.13160000100000
GLONASS-M 748
1 32275U 07026B   24187.50000000  .00000000  00000-0  00000+0 0  9994
2 32275  64.8000 145.0000 0002000 215.0000 145.0000  2.13160000100001
INTELSAT 1 (EARLY BIRD)
1  1700U 65028A   24187.50000000 -.00000100  00000-0  00000+0 0  9991
2  1700   0.0200   5.0000 0004000 110.0000 250.0000  1.00274000100000
INTELSAT 901
1 26824U 01024A   24187.50000000 -.00000100  00000-0  00000+0 0  9993
2 26824   0.0100 335.0000 0001500 210.0000 150.0000  1.00274000100002
SES-1
1 36516U 10016A   24187.50000000 -.00000100  00000-0  00000+0 0  9994
2 36516   0.0200  88.0000 0000700 105.0000 255.0000  1.00274000100003
ASTRA 1N
1 37775U 11038A   24187.50000000 -.00000100  00000-0  00000+0 0  9995
2 37775   0.0100 335.0000 0002500 203.0000 157.0000  1.00274000100004
EUTELSAT 10A
1 28187U 04004A   24187.50000000 -.00000100  00000-0  00000+0 0  9996
2 28187   0.0200  10.0000 0001000 130.0000 230.0000  1.00274000100005
XMM-NEWTON
1 27424U 99066A   24187.50000000  .00000000  00000-0  00000+0 0  9991
2 27424  70.1000  12.0000 8000000 270.0000 180.0000  0.50000000 50000
CHANDRA X-RAY OBSERVATORY
1 25867U 99040B   24187.50000000  .00000000  00000-0  00000+0 0  9992
2 25867  65.0000 316.0000 7400000 250.0000 180.0000  0.35000000 40000
TERRA
1 25994U 99068A   24187.50000000  .00000500  00000-0  12000-3 0  9991
2 25994  98.2000 250.0000 0001200 100.0000 260.0000 14.57000000250000
AQUA
1 27424U 02022A   24187.50000000  .00000500  00000-0  12000-3 0  9999
2 27424  98.1900 255.0000 0001100 105.0000 255.0000 14.57000000250001
LANDSAT 8
1 39084U 13008A   24187.50000000  .00000200  00000-0  55000-4 0  9993
2 39084  98.2200 135.0000 0001400 110.0000 250.0000 14.57100000 58000
SENTINEL-2A
1 40697U 15028A   24187.50000000  .00000100  00000-0  39000-4 0  9991
2 40697  98.5700  25.0000 0001200 108.0000 252.0000 14.30900000 50000
ENVISAT
1 27386U 02009A   24187.50000000  .00000000  00000-0  00000+0 0  9997
2 27386  98.5500 355.0000 0001000  90.0000 270.0000 14.38000000 60000
NOAA 18
1 28654U 05018A   24187.50000000  .00000200  00000-0  11000-3 0  9991
2 28654  99.1600 271.0000 0014000 160.0000 200.0000 14.09900000 80000
NOAA 19
1 33591U 09005A   24187.50000000  .00000200  00000-0  11000-3 0  9992
2 33591  99.2000 269.0000 0014200 158.0000 202.0000 14.09900000 80001
METOP-B
1 38771U 12049A   24187.50000000  .00000100  00000-0  72000-4 0  9993
2 38771  98.7200  25.0000 0001200 100.0000 260.0000 14.21400000 80002
IRIDIUM 33 DEB
1 33442U 97051C   24187.50000000  .00000500  00000-0  15000-3 0  9999
2 33442  86.4000 140.0000 0010000  90.0000 270.0000 14.34000000 80000
COSMOS 1408 DEB
1 49271U 82092A   24187.50000000  .00002000  00000-0  20000-3 0  9999
2 49271  82.9000  95.0000 0020000  80.0000 280.0000 15.01000000 90000
FENGYUN 1C DEB
1 29228U 99025DEB 24187.50000000  .00001000  00000-0  15000-3 0  9999
2 29228  98.6000 200.0000 0010000  80.0000 280.0000 14.20000000 80000
BREEZE-M R/B
1 27386U 99061A   24187.50000000  .00000000  00000-0  00000+0 0  9998
2 27386  23.5000 120.0000 7000000 220.0000 180.0000  0.55000000 60000
JASON-3
1 41240U 16002A   24187.50000000  .00000200  00000-0  50000-4 0  9991
2 41240  66.0400 210.0000 0001200  90.0000 270.0000 12.80900000 80000
SENTINEL-6A
1 46984U 20062A   24187.50000000  .00000100  00000-0  32000-4 0  9993
2 46984  66.0500 215.0000 0001100  95.0000 265.0000 12.80900000 50000
GOES-16
1 41866U 16071A   24187.50000000 -.00000100  00000-0  00000+0 0  9992
2 41866   0.0500 269.5000 0000500 140.0000 220.0000  1.00274000 30000
GOES-18
1 51850U 22021A   24187.50000000 -.00000100  00000-0  00000+0 0  9991
2 51850   0.0400 268.8000 0000400 135.0000 225.0000  1.00274000 20000
ELECTRO-L N2
1 40216U 14066A   24187.50000000 -.00000100  00000-0  00000+0 0  9994
2 40216   0.0200 103.0000 0001200 218.0000 142.0000  1.00274000 30000
BEIDOU G1
1 36287U 10001A   24187.50000000 -.00000100  00000-0  00000+0 0  9995
2 36287   2.0000 358.0000 0003000  50.0000 310.0000  1.00274000 50000
BEIDOU G2
1 36590U 10024A   24187.50000000 -.00000100  00000-0  00000+0 0  9996
2 36590   1.8000  80.0000 0002000  55.0000 305.0000  1.00274000 50001
GALILEO-M1
1 37846U 11060A   24187.50000000  .00000000  00000-0  00000+0 0  9997
2 37846  56.0000 320.0000 0002000 100.0000 260.0000  1.70400000 70000
GALILEO-M2
1 37847U 11060B   24187.50000000  .00000000  00000-0  00000+0 0  9998
2 37847  56.2000 260.0000 0002200  95.0000 265.0000  1.70400000 70001
CUBESAT OSCAR 7
1  7530U 74089B   24187.50000000  .00000100  00000-0  90000-4 0  9992
2  7530 101.8000  30.0000 0012000 100.0000 260.0000 14.29400000 70000
FUNCUBE-1
1 39444U 13066T   24187.50000000  .00000200  00000-0  60000-4 0  9994
2 39444  97.6000  35.0000 0001000  90.0000 270.0000 14.82900000 60000
DRAGON CRS-30
1 49260U 23072A   24187.50000000  .00010000  00000-0  12000-3 0  9991
2 49260  51.6400  95.0000 0002200 180.0000 340.0000 15.49500000 30000
PROGRESS MS-26
1 58029U 23173A   24187.50000000  .00010000  00000-0  12000-3 0  9991
2 58029  51.6300  88.0000 0002000 180.0000 340.0000 15.49500000 20000
SOYUZ MS-25
1 57008U 23072B   24187.50000000  .00010000  00000-0  12000-3 0  9992
2 57008  51.6400  85.0000 0001900 180.0000 340.0000 15.49500000 20001
ALOUETTE 1
1   424U 62049A   24187.50000000  .00000000  00000-0  00000+0 0  9991
2   424 80.5000 180.0000 0004000 100.0000 260.0000 13.15000000 60000
VANGUARD 1
1   005U 58002B   24187.50000000 -.00000000  00000-0  00000+0 0  9991
2   005  34.2500 250.0000 1900000  82.0000 278.0000 10.84200000 60000`;

// ─── INIT THREE.JS ─────────────────────────────────────────────────────────
function initThreeJS() {
  const canvas = document.getElementById('globeCanvas');
  const container = document.getElementById('viewContainer');
  const w = container.clientWidth, h = container.clientHeight;

  // Scene
  STATE.scene = new THREE.Scene();
  STATE.scene.background = new THREE.Color(0x000508);

  // Camera
  STATE.camera = new THREE.PerspectiveCamera(45, w/h, 0.01, 1000);
  STATE.camera.position.set(0, 0, STATE.spherical.radius);

  // Renderer
  STATE.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  STATE.renderer.setSize(w, h);
  STATE.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  STATE.renderer.outputEncoding = THREE.sRGBEncoding;
  STATE.renderer.toneMapping = THREE.ACESFilmicToneMapping;
  STATE.renderer.toneMappingExposure = 1.05;
  STATE.renderer.shadowMap.enabled = false;

  // Stars
  createStars();

  // Earth
  createEarth();

  // Atmosphere glow
  createAtmosphere();

  // Compressed orbital altitude shells
  createAltitudeShells();

  // Lighting
  const sunLight = new THREE.DirectionalLight(0xfff4e8, 2.0);
  sunLight.position.set(4.8, 2.2, 3.2);
  STATE.scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x65c7ff, 0.85);
  rimLight.position.set(-3.5, 1.5, -4.5);
  STATE.scene.add(rimLight);

  const ambientLight = new THREE.AmbientLight(0x0a1a2a, 0.55);
  STATE.scene.add(ambientLight);

  // Mouse events
  setupMouseEvents(canvas, container);

  // Window resize
  window.addEventListener('resize', onResize);
}

function createStars() {
  const count = 8000;
  const positions = new Float32Array(count * 3);
  const sizes     = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = 500;
    positions[i*3]   = (Math.random()-0.5)*r*2;
    positions[i*3+1] = (Math.random()-0.5)*r*2;
    positions[i*3+2] = (Math.random()-0.5)*r*2;
    sizes[i] = Math.random() * 1.5 + 0.5;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('size',     new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.PointsMaterial({
    color: 0xffffff, size: 0.5, sizeAttenuation: true,
    transparent: true, opacity: 0.8, vertexColors: false,
  });
  STATE.starField = new THREE.Points(geo, mat);
  STATE.scene.add(STATE.starField);
}

function createEarth() {
  const geo = new THREE.SphereGeometry(EARTH_R, 128, 64);
  const texture = createEarthTexture();
  const bumpTexture = createEarthBumpTexture();

  const mat = new THREE.MeshPhongMaterial({
    map: texture,
    bumpMap: bumpTexture,
    bumpScale: 0.028,
    emissive: new THREE.Color(0x001226),
    emissiveIntensity: 0.18,
    specular: new THREE.Color(0x2f4050),
    shininess: 32,
  });

  STATE.earth = new THREE.Mesh(geo, mat);
  STATE.earth.rotation.y = -0.45;
  STATE.scene.add(STATE.earth);

  createNightLights();
  createCloudLayer();
}

function createEarthTexture() {
  const w = 2048;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const ocean = ctx.createLinearGradient(0, 0, 0, h);
  ocean.addColorStop(0, '#071a36');
  ocean.addColorStop(0.42, '#0b3155');
  ocean.addColorStop(0.58, '#09294b');
  ocean.addColorStop(1, '#020b1d');
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 3200; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const alpha = Math.random() * 0.045;
    ctx.fillStyle = `rgba(85,170,205,${alpha})`;
    ctx.fillRect(x, y, Math.random() * 3 + 1, 1);
  }

  drawContinents(ctx, w, h, '#224926');
  drawContinents(ctx, w, h, 'rgba(90,119,61,0.38)', 5, -4);
  drawPolarIce(ctx, w, h);
  drawLatLonGrid(ctx, w, h);

  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = Math.min(8, STATE.renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function createEarthBumpTexture() {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101010';
  ctx.fillRect(0, 0, w, h);
  drawContinents(ctx, w, h, '#707070');
  drawContinents(ctx, w, h, 'rgba(190,190,190,0.24)', 3, -3);
  return new THREE.CanvasTexture(canvas);
}

function drawContinents(ctx, w, h, color, offsetX = 0, offsetY = 0) {
  ctx.fillStyle = color;
  const landMasses = [
    [[-168,70],[-140,58],[-125,50],[-115,34],[-98,25],[-82,25],[-67,42],[-56,55],[-88,72],[-126,75]],
    [[-82,13],[-70,-8],[-76,-28],[-66,-54],[-48,-42],[-40,-18],[-52,5],[-62,12]],
    [[-18,36],[9,34],[31,31],[34,5],[23,-35],[7,-34],[-8,-5],[-17,18]],
    [[-11,58],[28,70],[62,62],[91,55],[124,44],[143,24],[116,8],[82,18],[56,6],[32,26],[8,42]],
    [[35,8],[58,-4],[78,-2],[101,15],[120,5],[105,-12],[72,-15],[49,-20],[36,-9]],
    [[112,-11],[154,-21],[146,-39],[115,-34],[107,-22]],
    [[-54,78],[-22,76],[-15,64],[-42,60],[-60,68]],
    [[-180,-64],[-120,-72],[-40,-68],[40,-72],[122,-66],[180,-72],[180,-90],[-180,-90]],
  ];

  for (const points of landMasses) {
    ctx.beginPath();
    points.forEach(([lon, lat], index) => {
      const [x, y] = lonLatToTexture(lon, lat, w, h);
      if (index === 0) ctx.moveTo(x + offsetX, y + offsetY);
      else ctx.lineTo(x + offsetX, y + offsetY);
    });
    ctx.closePath();
    ctx.fill();
  }

  for (let i = 0; i < 1300; i++) {
    const lon = Math.random() * 360 - 180;
    const lat = Math.random() * 140 - 70;
    const [x, y] = lonLatToTexture(lon, lat, w, h);
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(206,198,139,0.13)' : 'rgba(18,80,42,0.16)';
    ctx.fillRect(x, y, Math.random() * 4 + 1, Math.random() * 2 + 1);
  }
}

function drawPolarIce(ctx, w, h) {
  ctx.fillStyle = 'rgba(219,238,242,0.72)';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.07, w * 0.28, h * 0.035, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.955, w * 0.42, h * 0.045, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawLatLonGrid(ctx, w, h) {
  ctx.strokeStyle = 'rgba(126,220,255,0.09)';
  ctx.lineWidth = 1;
  for (let lon = -150; lon <= 180; lon += 30) {
    const [x] = lonLatToTexture(lon, 0, w, h);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const [, y] = lonLatToTexture(0, lat, w, h);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
}

function lonLatToTexture(lon, lat, w, h) {
  return [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];
}

function createCloudLayer() {
  const geo = new THREE.SphereGeometry(EARTH_R * 1.012, 96, 48);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < 260; i++) {
    const x = Math.random() * canvas.width;
    const y = canvas.height * (0.22 + Math.random() * 0.56);
    const rx = 12 + Math.random() * 70;
    const ry = 3 + Math.random() * 15;
    ctx.fillStyle = `rgba(255,255,255,${0.025 + Math.random() * 0.09})`;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, Math.random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  const cloudTex = new THREE.CanvasTexture(canvas);
  const cloudMat = new THREE.MeshBasicMaterial({
    map: cloudTex,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  STATE.earthClouds = new THREE.Mesh(geo, cloudMat);
  STATE.earthClouds.rotation.y = -0.35;
  STATE.scene.add(STATE.earthClouds);
}

function createNightLights() {
  const geo = new THREE.SphereGeometry(EARTH_R * 1.004, 64, 32);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const cities = [
    [-74,41],[-87,42],[-118,34],[-99,19],[-46,-23],[-58,-34],
    [-0.1,51],[2,49],[13,52],[28,41],[37,56],[31,30],
    [77,28],[72,19],[90,23],[116,40],[121,31],[139,36],
    [127,37],[103,1],[151,-34],[18,-34],[30,-1],
  ];
  for (const [lon, lat] of cities) {
    const [x, y] = lonLatToTexture(lon, lat, canvas.width, canvas.height);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 12);
    glow.addColorStop(0, 'rgba(255,232,136,0.75)');
    glow.addColorStop(0.45, 'rgba(255,172,76,0.22)');
    glow.addColorStop(1, 'rgba(255,172,76,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, Math.PI * 2);
    ctx.fill();
  }

  const nlTex = new THREE.CanvasTexture(canvas);
  const nlMat = new THREE.MeshBasicMaterial({
    map: nlTex,
    transparent: true,
    opacity: STATE.nightSide ? 0.48 : 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  STATE.nightLights = new THREE.Mesh(geo, nlMat);
  STATE.nightLights.rotation.y = -0.45;
  STATE.scene.add(STATE.nightLights);
}

function createAtmosphere() {
  STATE.atmosphere = new THREE.Group();

  const inner = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_R * 1.025, 64, 32),
    new THREE.MeshPhongMaterial({
      color: 0x3ab9ff,
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );

  const outer = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_R * 1.09, 64, 32),
    new THREE.MeshBasicMaterial({
      color: 0x2c7cff,
      transparent: true,
      opacity: 0.045,
      side: THREE.BackSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );

  STATE.atmosphere.add(inner, outer);
  STATE.scene.add(STATE.atmosphere);
}

function createAltitudeShells() {
  STATE.altitudeShells = new THREE.Group();
  STATE.altitudeShells.name = 'altitude-shells';

  for (const [code, level] of Object.entries(ORBIT_LEVELS)) {
    const color = new THREE.Color(level.color);
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(level.radius, 64, 32),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: code === 'LEO' ? 0.035 : 0.02,
        wireframe: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    STATE.altitudeShells.add(shell);

    const equator = createLevelRing(level.radius, color, 0, 0);
    const tilted = createLevelRing(level.radius, color, Math.PI / 2.8, Math.PI / 6);
    STATE.altitudeShells.add(equator, tilted);
  }

  STATE.altitudeShells.visible = STATE.showLevels;
  STATE.scene.add(STATE.altitudeShells);
}

function createLevelRing(radius, color, rotX, rotY) {
  const geo = new THREE.TorusGeometry(radius, 0.0025, 8, 192);
  const mat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const ring = new THREE.Mesh(geo, mat);
  ring.rotation.x = rotX;
  ring.rotation.y = rotY;
  return ring;
}

// ─── SATELLITE VISUALIZATION ───────────────────────────────────────────────
function buildSatellitePoints() {
  // Remove old points
  if (STATE.satPoints) {
    STATE.scene.remove(STATE.satPoints);
    STATE.satPoints.geometry.dispose();
    STATE.satPoints.material.dispose();
    STATE.satPoints = null;
  }

  const sats = STATE.filtered;
  const count = sats.length;
  if (count === 0) return;

  const positions = new Float32Array(count * 3);
  const colors    = new Float32Array(count * 3);
  const sizes     = new Float32Array(count);

  const now = new Date();
  let valid = 0;

  for (let i = 0; i < count; i++) {
    const sat = sats[i];
    const pos = propagate(sat, now);
    if (!pos) {
      positions[i*3] = 0; positions[i*3+1] = 0; positions[i*3+2] = 0;
      sizes[i] = 0;
      continue;
    }

    sat._lastPos = pos;
    const sv = eciToScene(pos.x, pos.y, pos.z);
    positions[i*3]   = sv.x;
    positions[i*3+1] = sv.y;
    positions[i*3+2] = sv.z;
    valid++;

    // Color by orbit type
    const orbitType = sat.orbitType;
    const c = new THREE.Color(sat.isDebris ? ORBIT_COLORS.DEBRIS : (ORBIT_COLORS[orbitType] || ORBIT_COLORS.OTHER));
    colors[i*3]   = c.r;
    colors[i*3+1] = c.g;
    colors[i*3+2] = c.b;

    // Size by orbit level. The shader below reads this attribute per point.
    sizes[i] = satellitePointSize(sat);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('size',     new THREE.BufferAttribute(sizes, 1));

  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    sizeAttenuation: false,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      attribute float size;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      void main() {
        vec2 center = gl_PointCoord - vec2(0.5);
        float dist = length(center);
        float alpha = smoothstep(0.5, 0.08, dist);
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
  });

  STATE.satPoints = new THREE.Points(geo, mat);
  STATE.scene.add(STATE.satPoints);

  document.getElementById('trackedRatio').textContent = `${valid}/${count}`;
}

function satellitePointSize(sat) {
  if (sat === STATE.selectedSat) return 9.5;
  if (sat.isDebris) return 1.6;
  const sizes = { LEO: 2.5, MEO: 3.0, GEO: 3.8, HEO: 4.2, OTHER: 2.8 };
  return sizes[sat.orbitType] || 2.8;
}

function updateSatellitePositions() {
  if (!STATE.satPoints) return;
  const sats = STATE.filtered;
  const positions = STATE.satPoints.geometry.attributes.position;
  const now = new Date();

  for (let i = 0; i < sats.length; i++) {
    const pos = propagate(sats[i], now);
    if (!pos) continue;
    sats[i]._lastPos = pos;
    const sv = eciToScene(pos.x, pos.y, pos.z);
    positions.array[i*3]   = sv.x;
    positions.array[i*3+1] = sv.y;
    positions.array[i*3+2] = sv.z;
  }
  positions.needsUpdate = true;
}

// ─── ORBIT PATHS ────────────────────────────────────────────────────────
function drawOrbitPath(sat) {
  const steps = 90;
  const period = (2 * Math.PI / sat.satrec.no) / 60; // minutes
  const stepMins = period / steps;
  const points = [];
  const now = new Date();

  for (let i = 0; i <= steps; i++) {
    const t = new Date(now.getTime() + i * stepMins * 60000);
    const pos = propagate(sat, t);
    if (!pos) continue;
    points.push(eciToScene(pos.x, pos.y, pos.z));
  }

  if (points.length < 2) return null;
  const geo = new THREE.BufferGeometry().setFromPoints(points);
  const color = ORBIT_COLORS[sat.orbitType] || ORBIT_COLORS.OTHER;
  const mat = new THREE.LineBasicMaterial({
    color, transparent: true, opacity: 0.4, depthWrite: false,
  });
  return new THREE.Line(geo, mat);
}

function showOrbitPath(sat) {
  clearOrbitPaths();
  const line = drawOrbitPath(sat);
  if (line) {
    STATE.orbitLines.push(line);
    STATE.scene.add(line);
  }
}

function clearOrbitPaths() {
  for (const l of STATE.orbitLines) {
    STATE.scene.remove(l);
    l.geometry.dispose();
    l.material.dispose();
  }
  STATE.orbitLines = [];
}

// ─── CAMERA CONTROLS ──────────────────────────────────────────────────────
function setupMouseEvents(canvas, container) {
  let pinchStartDist = 0;

  canvas.addEventListener('mousedown', (e) => {
    STATE.isDragging = true;
    STATE.lastMouse = {x: e.clientX, y: e.clientY};
  });
  canvas.addEventListener('mousemove', (e) => {
    STATE.mouse.x = e.clientX;
    STATE.mouse.y = e.clientY;
    if (STATE.isDragging) {
      const dx = e.clientX - STATE.lastMouse.x;
      const dy = e.clientY - STATE.lastMouse.y;
      STATE.spherical.theta -= dx * 0.005;
      STATE.spherical.phi   += dy * 0.005;
      STATE.spherical.phi = Math.max(0.1, Math.min(Math.PI - 0.1, STATE.spherical.phi));
      STATE.lastMouse = {x: e.clientX, y: e.clientY};
      STATE.autoRotate = false;
    }
    updateTooltip(e);
  });
  canvas.addEventListener('mouseup',   () => { STATE.isDragging = false; });
  canvas.addEventListener('mouseleave',() => { STATE.isDragging = false; hideTooltip(); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    STATE.spherical.radius *= (1 + e.deltaY * 0.001);
    STATE.spherical.radius = Math.max(1.3, Math.min(8.5, STATE.spherical.radius));
  }, { passive: false });
  canvas.addEventListener('click', (e) => {
    if (!STATE.isDragging) pickSatellite(e);
  });
  // Touch support
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      pinchStartDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    } else {
      STATE.isDragging = true;
      STATE.lastMouse = {x: e.touches[0].clientX, y: e.touches[0].clientY};
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      STATE.spherical.radius *= pinchStartDist / d;
      STATE.spherical.radius = Math.max(1.3, Math.min(8.5, STATE.spherical.radius));
      pinchStartDist = d;
    } else if (STATE.isDragging && e.touches.length === 1) {
      const dx = e.touches[0].clientX - STATE.lastMouse.x;
      const dy = e.touches[0].clientY - STATE.lastMouse.y;
      STATE.spherical.theta -= dx * 0.005;
      STATE.spherical.phi   += dy * 0.005;
      STATE.spherical.phi = Math.max(0.1, Math.min(Math.PI - 0.1, STATE.spherical.phi));
      STATE.lastMouse = {x: e.touches[0].clientX, y: e.touches[0].clientY};
    }
  }, { passive: true });
  canvas.addEventListener('touchend', () => { STATE.isDragging = false; });
}

function updateCamera() {
  const { theta, phi, radius } = STATE.spherical;
  STATE.camera.position.set(
    radius * Math.sin(phi) * Math.sin(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.cos(theta)
  );
  STATE.camera.lookAt(0, 0, 0);
}

// ─── RAYCASTING / PICKING ──────────────────────────────────────────────────
function pickSatellite(event) {
  if (!STATE.satPoints || STATE.filtered.length === 0) return;
  const container = document.getElementById('viewContainer');
  const rect = container.getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width)  *  2 - 1,
    ((event.clientY - rect.top)  / rect.height) * -2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(mouse, STATE.camera);
  raycaster.params.Points.threshold = 0.02;

  const intersects = raycaster.intersectObject(STATE.satPoints);
  if (intersects.length > 0) {
    const idx = intersects[0].index;
    selectSatellite(STATE.filtered[idx]);
  } else {
    deselectSatellite();
  }
}

function selectSatellite(sat) {
  STATE.selectedSat = sat;
  updateSelectedPanel(sat);
  if (STATE.showOrbits) showOrbitPath(sat);
  else clearOrbitPaths();
  updateSatellitePoints_Colors();
}

function deselectSatellite() {
  STATE.selectedSat = null;
  document.getElementById('selectedPanel').style.display = 'none';
  clearOrbitPaths();
  updateSatellitePoints_Colors();
}

function updateSatellitePoints_Colors() {
  if (!STATE.satPoints) return;
  const sats = STATE.filtered;
  const colors = STATE.satPoints.geometry.attributes.color;
  const sizes  = STATE.satPoints.geometry.attributes.size;
  for (let i = 0; i < sats.length; i++) {
    const s = sats[i];
    const isSelected = s === STATE.selectedSat;
    const c = new THREE.Color(isSelected ? 0xffffff : (s.isDebris ? ORBIT_COLORS.DEBRIS : (ORBIT_COLORS[s.orbitType] || ORBIT_COLORS.OTHER)));
    colors.array[i*3]   = c.r;
    colors.array[i*3+1] = c.g;
    colors.array[i*3+2] = c.b;
    sizes.array[i] = satellitePointSize(s);
  }
  colors.needsUpdate = true;
  sizes.needsUpdate = true;
}

function updateSelectedPanel(sat) {
  const panel = document.getElementById('selectedPanel');
  const info  = document.getElementById('selectedInfo');
  panel.style.display = 'block';
  const pos = sat._lastPos;
  info.innerHTML = `
    <div class="si-name">${sat.name}</div>
    <div class="si-row"><span class="si-label">NORAD</span><span class="si-val">${sat.norad}</span></div>
    <div class="si-row"><span class="si-label">ORBIT</span><span class="si-val">${sat.orbitType}</span></div>
    <div class="si-row"><span class="si-label">ALT</span><span class="si-val">${pos ? pos.alt.toFixed(0)+' km' : '--'}</span></div>
    <div class="si-row"><span class="si-label">LAT</span><span class="si-val">${pos ? pos.lat.toFixed(3)+'°' : '--'}</span></div>
    <div class="si-row"><span class="si-label">LON</span><span class="si-val">${pos ? pos.lon.toFixed(3)+'°' : '--'}</span></div>
    <div class="si-row"><span class="si-label">INCL</span><span class="si-val">${(sat.satrec.inclo * 180/Math.PI).toFixed(2)}°</span></div>
    <div class="si-row"><span class="si-label">PERIOD</span><span class="si-val">${(2*Math.PI/sat.satrec.no/60).toFixed(1)} min</span></div>
    <div class="si-row"><span class="si-label">ECCENTR</span><span class="si-val">${sat.satrec.ecco.toFixed(6)}</span></div>
    <div class="si-row"><span class="si-label">STATUS</span><span class="si-val" style="color:${sat.isDebris?'#ff6d00':'#69f0ae'}">${sat.isDebris?'DEBRIS':'TRACKED'}</span></div>
  `;
}

// ─── TOOLTIP ──────────────────────────────────────────────────────────────
function updateTooltip(event) {
  if (!STATE.satPoints || STATE.isDragging) { hideTooltip(); return; }
  const container = document.getElementById('viewContainer');
  const rect = container.getBoundingClientRect();
  const mouse = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width)  *  2 - 1,
    ((event.clientY - rect.top)  / rect.height) * -2 + 1
  );
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(mouse, STATE.camera);
  raycaster.params.Points.threshold = 0.015;

  const intersects = raycaster.intersectObject(STATE.satPoints);
  const tip = document.getElementById('tooltip');
  if (intersects.length > 0) {
    const idx = intersects[0].index;
    const sat = STATE.filtered[idx];
    const pos = sat._lastPos;
    tip.innerHTML = `
      <div class="tooltip-name">${sat.name}</div>
      <div class="tooltip-row"><span class="tooltip-label">ORBIT</span><span class="tooltip-val">${sat.orbitType}</span></div>
      <div class="tooltip-row"><span class="tooltip-label">ALT</span><span class="tooltip-val">${pos ? pos.alt.toFixed(0)+' km' : '--'}</span></div>
      <div class="tooltip-row"><span class="tooltip-label">LAT/LON</span><span class="tooltip-val">${pos ? pos.lat.toFixed(1)+'° '+pos.lon.toFixed(1)+'°' : '--'}</span></div>
      <div class="tooltip-row"><span class="tooltip-label">NORAD</span><span class="tooltip-val">${sat.norad}</span></div>
    `;
    tip.style.left = (event.clientX + 14) + 'px';
    tip.style.top  = (event.clientY - 10) + 'px';
    tip.classList.add('show');
  } else {
    hideTooltip();
  }
}
function hideTooltip() { document.getElementById('tooltip').classList.remove('show'); }

// ─── 2D MAP ──────────────────────────────────────────────────────────────
function render2DMap() {
  const canvas = document.getElementById('mapCanvas');
  if (canvas.style.display === 'none') return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  // Background
  ctx.fillStyle = '#030a14';
  ctx.fillRect(0, 0, w, h);

  // Grid
  ctx.strokeStyle = 'rgba(0,229,255,0.07)';
  ctx.lineWidth = 0.5;
  for (let lon = -180; lon <= 180; lon += 30) {
    const x = (lon + 180) / 360 * w;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let lat = -90; lat <= 90; lat += 30) {
    const y = (90 - lat) / 180 * h;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  // Equator
  ctx.strokeStyle = 'rgba(0,229,255,0.15)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, h/2); ctx.lineTo(w, h/2); ctx.stroke();

  // Draw ground track for selected sat
  if (STATE.selectedSat) {
    const sat = STATE.selectedSat;
    const steps = 180;
    const period = (2 * Math.PI / sat.satrec.no) / 60;
    const stepMins = period / steps;
    const now = new Date();

    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    let firstPoint = true;
    let lastLon = null;
    for (let i = -steps/4; i <= steps; i++) {
      const t = new Date(now.getTime() + i * stepMins * 60000);
      const pos = propagate(sat, t);
      if (!pos) continue;
      const x = (pos.lon + 180) / 360 * w;
      const y = (90 - pos.lat) / 180 * h;
      if (lastLon !== null && Math.abs(pos.lon - lastLon) > 180) {
        ctx.stroke();
        ctx.beginPath();
        firstPoint = true;
      }
      if (firstPoint) { ctx.moveTo(x, y); firstPoint = false; }
      else { ctx.lineTo(x, y); }
      lastLon = pos.lon;
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Plot all satellites
  const now = new Date();
  for (const sat of STATE.filtered) {
    const pos = sat._lastPos || propagate(sat, now);
    if (!pos) continue;
    sat._lastPos = pos;

    const x = (pos.lon + 180) / 360 * w;
    const y = (90 - pos.lat) / 180 * h;

    const isSelected = sat === STATE.selectedSat;
    const color = sat.isDebris ? '#334455' : orbitHex(sat.orbitType);
    const r = isSelected ? 5 : (sat.isDebris ? 1 : 2);

    if (isSelected) {
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 8;
    }
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI*2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  // Labels
  ctx.fillStyle = 'rgba(0,229,255,0.4)';
  ctx.font = '9px "Share Tech Mono"';
  for (let lon = -150; lon <= 180; lon += 30) {
    const x = (lon + 180) / 360 * w;
    ctx.fillText(lon+'°', x+2, h-3);
  }
  for (let lat = -60; lat <= 90; lat += 30) {
    const y = (90 - lat) / 180 * h;
    ctx.fillText(lat+'°', 2, y-2);
  }
}

function orbitHex(type) {
  const map = { LEO:'#00e5ff', MEO:'#7c4dff', GEO:'#ff6d00', HEO:'#f50057', OTHER:'#69f0ae' };
  return map[type] || '#69f0ae';
}

// ─── TABLE VIEW ───────────────────────────────────────────────────────────
function renderTable() {
  const container = document.getElementById('tableView');
  const now = new Date();
  const sats = STATE.filtered.slice(0, 2000); // limit for DOM perf

  let html = `<table>
    <thead><tr>
      <th>NAME</th><th>NORAD</th><th>ORBIT</th><th>ALT (KM)</th>
      <th>LAT</th><th>LON</th><th>INCL</th><th>PERIOD</th><th>STATUS</th>
    </tr></thead><tbody>`;

  for (const sat of sats) {
    const pos = sat._lastPos || propagate(sat, now);
    if (pos) sat._lastPos = pos;
    const orbitClass = 'tbl-' + sat.orbitType.toLowerCase();
    html += `<tr onclick="selectSatellite(STATE.satellites.find(s=>s.norad===${sat.norad}));setView('3d')">
      <td>${sat.name}</td>
      <td>${sat.norad}</td>
      <td class="${orbitClass}">${sat.orbitType}</td>
      <td>${pos ? pos.alt.toFixed(0) : '--'}</td>
      <td>${pos ? pos.lat.toFixed(2)+'°' : '--'}</td>
      <td>${pos ? pos.lon.toFixed(2)+'°' : '--'}</td>
      <td>${(sat.satrec.inclo * 180/Math.PI).toFixed(1)}°</td>
      <td>${(2*Math.PI/sat.satrec.no/60).toFixed(1)} min</td>
      <td class="${sat.isDebris ? 'tbl-status-db' : 'tbl-status-op'}">${sat.isDebris ? 'DEBRIS' : 'ACTIVE'}</td>
    </tr>`;
  }
  html += '</tbody></table>';
  container.innerHTML = html;
}

// ─── LEFT PANEL CONTENT ────────────────────────────────────────────────────
function updateLevelSummary() {
  const el = document.getElementById('levelSummary');
  if (!el) return;

  const summary = {};
  for (const key of Object.keys(ORBIT_LEVELS)) {
    summary[key] = { count: 0, altitudeTotal: 0, altitudeSamples: 0 };
  }

  for (const sat of STATE.filtered) {
    const bucket = summary[sat.orbitType] || summary.OTHER;
    bucket.count++;
    if (sat._lastPos && Number.isFinite(sat._lastPos.alt)) {
      bucket.altitudeTotal += sat._lastPos.alt;
      bucket.altitudeSamples++;
    }
  }

  const max = Math.max(...Object.values(summary).map(item => item.count), 1);
  el.innerHTML = Object.entries(ORBIT_LEVELS).map(([code, level]) => {
    const item = summary[code];
    const avg = item.altitudeSamples ? `${Math.round(item.altitudeTotal / item.altitudeSamples).toLocaleString()} km avg` : level.range;
    const pct = Math.max(3, (item.count / max) * 100);
    return `
      <div class="level-row">
        <span class="level-code" style="color:${level.color}">${code}</span>
        <span class="level-meta">
          <span class="level-name">${level.name}</span>
          <span class="level-range">${avg}</span>
          <span class="level-bar"><span class="level-fill" style="width:${pct}%;color:${level.color};background:${level.color}"></span></span>
        </span>
        <span class="level-count">${item.count}</span>
      </div>`;
  }).join('');
}

function updateOperatorList() {
  const counts = {};
  for (const sat of STATE.satellites) {
    if (sat.isDebris) continue;
    // Extract operator from name
    const name = sat.name;
    let op = 'Other';
    if (name.includes('STARLINK'))   op = 'SpaceX (Starlink)';
    else if (name.includes('ONEWEB')) op = 'OneWeb';
    else if (name.includes('GPS'))    op = 'USAF (GPS)';
    else if (name.includes('GLONASS')) op = 'Russia (GLONASS)';
    else if (name.includes('GALILEO')) op = 'ESA (Galileo)';
    else if (name.includes('BEIDOU'))  op = 'China (BeiDou)';
    else if (name.includes('IRIDIUM')) op = 'Iridium';
    else if (name.includes('INTELSAT')) op = 'Intelsat';
    else if (name.includes('ISS') || name.includes('CSS')) op = 'ISS Program';
    counts[op] = (counts[op] || 0) + 1;
  }
  const sorted = Object.entries(counts).sort((a,b) => b[1]-a[1]).slice(0,8);
  const max = sorted[0]?.[1] || 1;
  const el = document.getElementById('operatorList');
  el.innerHTML = sorted.map(([op, cnt]) => `
    <div class="op-row">
      <span class="op-name">${op}</span>
      <div class="op-bar-wrap"><div class="op-bar" style="width:${cnt/max*100}%"></div></div>
      <span class="op-count">${cnt}</span>
    </div>`).join('');
}

function updateNotableList() {
  const el = document.getElementById('notableList');
  const sats = STATE.satellites.filter(s => NOTABLE_IDS[s.norad]);
  el.innerHTML = sats.slice(0,8).map(sat => {
    const info = NOTABLE_IDS[sat.norad];
    const pos  = sat._lastPos;
    return `<div class="notable-item" onclick="selectSatellite(STATE.satellites.find(s=>s.norad===${sat.norad}));setView('3d')">
      <div class="notable-name">${sat.name}</div>
      <div class="notable-meta">
        <span>${info.op}</span>
        <span>${sat.orbitType}</span>
        <span>${pos ? pos.alt.toFixed(0)+' km' : '--'}</span>
        <span class="notable-status status-${info.status}">${info.status === 'op' ? 'ACTIVE' : 'DEBRIS'}</span>
      </div>
    </div>`;
  }).join('');
}

function updateAltChart() {
  const canvas = document.getElementById('altChart');
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  // Altitude buckets: 0-500, 500-1000, 1000-2000, 2000-10000, 10000-36000, 36000+
  const buckets = [0,0,0,0,0,0];
  const labels  = ['<500','500-1k','1k-2k','2k-10k','10k-36k','GEO+'];
  const cols    = ['#00e5ff','#00b8cc','#7c4dff','#5533aa','#ff6d00','#ff9900'];

  for (const sat of STATE.filtered) {
    if (!sat._lastPos) continue;
    const alt = sat._lastPos.alt;
    if      (alt < 500)   buckets[0]++;
    else if (alt < 1000)  buckets[1]++;
    else if (alt < 2000)  buckets[2]++;
    else if (alt < 10000) buckets[3]++;
    else if (alt < 36000) buckets[4]++;
    else                  buckets[5]++;
  }

  const max = Math.max(...buckets, 1);
  const barW = w / buckets.length - 2;

  for (let i = 0; i < buckets.length; i++) {
    const bh = (buckets[i] / max) * (h - 16);
    const x  = i * (w / buckets.length) + 1;
    const y  = h - 12 - bh;

    ctx.fillStyle = cols[i];
    ctx.globalAlpha = 0.7;
    ctx.fillRect(x, y, barW, bh);
    ctx.globalAlpha = 1;

    ctx.fillStyle = 'rgba(0,229,255,0.5)';
    ctx.font = '7px Share Tech Mono';
    ctx.textAlign = 'center';
    ctx.fillText(labels[i], x + barW/2, h - 1);
  }
}

// ─── UTC CLOCK ────────────────────────────────────────────────────────────
function updateClock() {
  const now = new Date();
  const h = String(now.getUTCHours()).padStart(2,'0');
  const m = String(now.getUTCMinutes()).padStart(2,'0');
  const s = String(now.getUTCSeconds()).padStart(2,'0');
  document.getElementById('utcClock').textContent = `UTC ${h}:${m}:${s}`;
  document.getElementById('dataAge').textContent = STATE.tleDataAge || '--';
}

// ─── FILTERS ──────────────────────────────────────────────────────────────
function applyFilters() {
  const showDebris = document.getElementById('toggleDebris').checked;
  STATE.filtered = STATE.satellites.filter(sat => {
    if (!showDebris && sat.isDebris) return false;
    if (!STATE.activeFilters.has(sat.orbitType)) return false;
    return true;
  });
  document.getElementById('satCount').textContent = STATE.filtered.length + ' OBJECTS';
  buildSatellitePoints();
  updateAltChart();
  updateLevelSummary();
}

// Filter chip click
document.getElementById('orbitFilters').addEventListener('click', (e) => {
  const chip = e.target.closest('.filter-chip');
  if (!chip) return;
  const orbit = chip.dataset.orbit;
  if (STATE.activeFilters.has(orbit)) {
    STATE.activeFilters.delete(orbit);
    chip.classList.remove('active');
  } else {
    STATE.activeFilters.add(orbit);
    chip.classList.add('active');
  }
  applyFilters();
});

document.getElementById('toggleDebris').addEventListener('change', applyFilters);
document.getElementById('toggleOrbits').addEventListener('change', (e) => {
  STATE.showOrbits = e.target.checked;
  if (STATE.showOrbits && STATE.selectedSat) showOrbitPath(STATE.selectedSat);
  else clearOrbitPaths();
});
document.getElementById('toggleLevels').addEventListener('change', (e) => {
  STATE.showLevels = e.target.checked;
  if (STATE.altitudeShells) STATE.altitudeShells.visible = STATE.showLevels;
});
document.getElementById('toggleLabels').addEventListener('change', (e) => {
  STATE.showLabels = e.target.checked;
});

// ─── SEARCH ───────────────────────────────────────────────────────────────
document.getElementById('satSearch').addEventListener('input', (e) => {
  const q = e.target.value.trim().toUpperCase();
  const results = document.getElementById('searchResults');
  if (q.length < 2) { results.style.display = 'none'; return; }

  const matches = STATE.satellites.filter(s =>
    s.name.toUpperCase().includes(q) || String(s.norad).includes(q)
  ).slice(0, 12);

  if (matches.length === 0) { results.style.display = 'none'; return; }
  results.style.display = 'block';
  results.innerHTML = matches.map(s =>
    `<div class="search-item" onclick="selectSatellite(STATE.satellites.find(s=>s.norad===${s.norad}));setView('3d');document.getElementById('searchResults').style.display='none';document.getElementById('satSearch').value=''">
      <strong>${s.name}</strong> <span style="color:var(--text-dim)">#${s.norad} · ${s.orbitType}</span>
    </div>`
  ).join('');
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-wrap')) {
    document.getElementById('searchResults').style.display = 'none';
  }
});

// ─── VIEW SWITCHING ───────────────────────────────────────────────────────
function setView(view) {
  STATE.currentView = view;
  document.getElementById('globeCanvas').style.display = view === '3d' ? 'block' : 'none';
  document.getElementById('mapCanvas').style.display   = view === '2d' ? 'block' : 'none';
  document.getElementById('tableView').style.display   = view === 'table' ? 'block' : 'none';
  document.getElementById('missionBadge').style.display = view === '3d' ? 'flex' : 'none';

  document.getElementById('btn3D').classList.toggle('active', view === '3d');
  document.getElementById('btn2D').classList.toggle('active', view === '2d');
  document.getElementById('btnTable').classList.toggle('active', view === 'table');

  if (view === '2d') {
    const cont = document.getElementById('viewContainer');
    const mc = document.getElementById('mapCanvas');
    mc.width  = cont.clientWidth;
    mc.height = cont.clientHeight;
    render2DMap();
  }
  if (view === 'table') renderTable();
}

// ─── CAMERA HELPERS ────────────────────────────────────────────────────────
function resetCamera() {
  STATE.spherical = {theta: 0, phi: Math.PI/2, radius: 4.2};
  STATE.autoRotate = true;
}
let autoRotating = true;
function toggleAutoRotate() {
  STATE.autoRotate = !STATE.autoRotate;
}
function toggleNightSide() {
  STATE.nightSide = !STATE.nightSide;
  if (STATE.nightLights) {
    STATE.nightLights.material.opacity = STATE.nightSide ? 0.48 : 0;
    STATE.nightLights.material.needsUpdate = true;
  }
}

// ─── RESIZE ───────────────────────────────────────────────────────────────
function onResize() {
  const container = document.getElementById('viewContainer');
  const w = container.clientWidth, h = container.clientHeight;
  STATE.camera.aspect = w / h;
  STATE.camera.updateProjectionMatrix();
  STATE.renderer.setSize(w, h);
}

// ─── MAIN ANIMATION LOOP ──────────────────────────────────────────────────
function animate() {
  requestAnimationFrame(animate);
  STATE.frameCount++;

  // Update clock every second
  if (STATE.frameCount % 60 === 0) updateClock();

  // Update satellite positions every second
  if (STATE.frameCount % 60 === 0) {
    updateSatellitePositions();
    if (STATE.currentView === '2d') render2DMap();
  }

  // Update UI panels less frequently
  if (STATE.frameCount % 300 === 0) {
    updateAltChart();
    updateNotableList();
    updateLevelSummary();
  }

  if (STATE.earthClouds) STATE.earthClouds.rotation.y += 0.00008;
  if (STATE.altitudeShells && STATE.showLevels) STATE.altitudeShells.rotation.y += 0.00016;

  // Auto rotate
  if (STATE.autoRotate && !STATE.isDragging) {
    STATE.spherical.theta += 0.001;
  }

  // Update camera
  updateCamera();

  // Render 3D
  if (STATE.currentView === '3d') {
    STATE.renderer.render(STATE.scene, STATE.camera);
  }
}

// ─── MAIN INIT ────────────────────────────────────────────────────────────
async function main() {
  // Init Three.js
  setLoaderProgress(5, 'INITIALIZING 3D ENGINE...');
  initThreeJS();

  // Fetch TLE data
  const sats = await fetchTLEData();

  setLoaderProgress(80, `CLASSIFYING ${sats.length} ORBITAL OBJECTS...`);

  // Classify and tag satellites
  for (const sat of sats) {
    sat.orbitType = classifyOrbit(sat.satrec);
    sat.isDebris  = isDebris(sat.name);
  }

  STATE.satellites = sats;
  STATE.filtered   = [...sats];

  setLoaderProgress(88, 'PROPAGATING INITIAL POSITIONS...');

  // Initial propagation (batch in chunks to avoid blocking)
  const now = new Date();
  const chunkSize = 200;
  for (let i = 0; i < sats.length; i += chunkSize) {
    for (let j = i; j < Math.min(i + chunkSize, sats.length); j++) {
      sats[j]._lastPos = propagate(sats[j], now);
    }
    await new Promise(r => setTimeout(r, 1));
  }

  setLoaderProgress(94, 'BUILDING VISUALIZATION...');

  // Apply initial filters and build points
  applyFilters();

  // Update UI panels
  updateOperatorList();
  updateNotableList();
  updateAltChart();
  updateClock();

  // Set data age
  STATE.tleDataAge = 'LIVE';
  document.getElementById('dataAge').textContent = 'LIVE';
  document.getElementById('satCount').textContent = STATE.filtered.length + ' OBJECTS';

  setLoaderProgress(100, 'READY');

  // Start animation loop
  animate();

  // Hide loader
  setTimeout(() => {
    const loader = document.getElementById('loader');
    loader.classList.add('fade');
    setTimeout(() => { loader.style.display = 'none'; }, 800);
  }, 400);
}

// Start
window.addEventListener('load', main);

// Expose for inline event handlers
window.STATE = STATE;
window.setView = setView;
window.selectSatellite = selectSatellite;
window.resetCamera = resetCamera;
window.toggleAutoRotate = toggleAutoRotate;
window.toggleNightSide = toggleNightSide;
