import fs from "node:fs";
import path from "node:path";

const USERNAME = "RotnoDas";
const OUT_DIR = path.resolve("assets/stats");
fs.mkdirSync(OUT_DIR, { recursive: true });

async function fetchJson(url) {
  const headers = { "User-Agent": "RotnoDas-Profile-Stats" };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchKomarevViews() {
  const res = await fetch(`https://komarev.com/ghpvc/?username=${USERNAME}&style=flat`, {
    headers: { "User-Agent": "RotnoDas-Profile-Stats" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for komarev`);
  const svg = await res.text();
  const match =
    svg.match(/PROFILE VIEWS:\s*([0-9,kKmM+.]+)/i) ||
    svg.match(/<text[^>]*>([0-9,]+)<\/text>\s*<\/g>/i);
  return match ? match[1].trim() : null;
}

function makeStatPill({
  width,
  label,
  value,
  accent,
  accentBg,
  iconSvg,
  valueWidth,
  ariaLabel,
}) {
  const h = 38;
  const rx = 19;
  const badgeH = 24;
  const badgeY = (h - badgeH) / 2;
  const badgeX = width - valueWidth - 8;
  const badgeCenterX = badgeX + valueWidth / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" role="img" aria-label="${ariaLabel}">
  <defs>
    <linearGradient id="pillBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#171F2B"/>
      <stop offset="100%" stop-color="#10151E"/>
    </linearGradient>
    <linearGradient id="rim" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.55"/>
      <stop offset="55%" stop-color="#30363D" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0.45"/>
    </linearGradient>
  </defs>
  <rect x="0.75" y="0.75" width="${width - 1.5}" height="${h - 1.5}" rx="${rx - 0.75}" fill="url(#pillBg)" stroke="url(#rim)" stroke-width="1.15"/>
  <g transform="translate(14, 11)">
    ${iconSvg}
  </g>
  <text x="37" y="23.2" fill="#9FB0C3" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12.5" font-weight="600" letter-spacing="0.1">${label}</text>
  <rect x="${badgeX}" y="${badgeY}" width="${valueWidth}" height="${badgeH}" rx="12" fill="${accentBg}" stroke="${accent}" stroke-opacity="0.45" stroke-width="1"/>
  <text x="${badgeCenterX}" y="23.2" text-anchor="middle" fill="#F0F6FC" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12" font-weight="700">${value}</text>
</svg>
`;
}

async function main() {
  let followers = 7;
  let publicRepos = 43;
  let views = "224";

  try {
    const user = await fetchJson(`https://api.github.com/users/${USERNAME}`);
    if (typeof user.followers === "number") followers = user.followers;
    if (typeof user.public_repos === "number") publicRepos = user.public_repos;
  } catch (err) {
    console.warn("GitHub API fallback:", err.message);
  }

  try {
    const liveViews = await fetchKomarevViews();
    if (liveViews) views = liveViews;
  } catch (err) {
    console.warn("Komarev fallback:", err.message);
  }

  const followersStr = String(followers);
  const followersValW = Math.max(34, followersStr.length * 9 + 18);
  const followersSvg = makeStatPill({
    width: 112 + followersValW,
    label: "Followers",
    value: followersStr,
    accent: "#00E5FF",
    accentBg: "rgba(0, 229, 255, 0.14)",
    valueWidth: followersValW,
    ariaLabel: `GitHub Followers: ${followersStr}`,
    iconSvg: `<circle cx="6.2" cy="5.2" r="2.7" fill="none" stroke="#00E5FF" stroke-width="1.5"/>
    <path d="M1.4 13.6c.4-2.5 2.4-4 4.8-4s4.4 1.5 4.8 4" fill="none" stroke="#00E5FF" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="12.2" cy="6" r="1.9" fill="none" stroke="#00E5FF" stroke-opacity="0.75" stroke-width="1.3"/>
    <path d="M12.4 9.7c1.4.3 2.5 1.3 2.8 3.1" fill="none" stroke="#00E5FF" stroke-opacity="0.75" stroke-width="1.3" stroke-linecap="round"/>`,
  });

  const viewsStr = `${views}+`;
  const viewsValW = Math.max(46, viewsStr.length * 8.5 + 16);
  const viewsSvg = makeStatPill({
    width: 132 + viewsValW,
    label: "Profile Views",
    value: viewsStr,
    accent: "#58A6FF",
    accentBg: "rgba(88, 166, 255, 0.14)",
    valueWidth: viewsValW,
    ariaLabel: `Profile Views: ${viewsStr}`,
    iconSvg: `<path d="M1 8s2.8-4.8 7-4.8S15 8 15 8s-2.8 4.8-7 4.8S1 8 1 8z" fill="none" stroke="#58A6FF" stroke-width="1.5" stroke-linejoin="round"/>
    <circle cx="8" cy="8" r="2.2" fill="#58A6FF"/>`,
  });

  const ossVal = `Active · ${publicRepos}`;
  const ossValW = Math.max(78, ossVal.length * 7.4 + 18);
  const ossSvg = makeStatPill({
    width: 128 + ossValW,
    label: "Open Source",
    value: ossVal,
    accent: "#10DC86",
    accentBg: "rgba(16, 220, 134, 0.14)",
    valueWidth: ossValW,
    ariaLabel: `Open Source: ${ossVal} public repositories`,
    iconSvg: `<circle cx="8" cy="8" r="6.5" fill="#10DC86" fill-opacity="0.18">
      <animate attributeName="r" values="4.5;7.2;4.5" dur="2.2s" repeatCount="indefinite"/>
      <animate attributeName="fill-opacity" values="0.32;0.06;0.32" dur="2.2s" repeatCount="indefinite"/>
    </circle>
    <circle cx="8" cy="8" r="3.4" fill="#10DC86"/>`,
  });

  fs.writeFileSync(path.join(OUT_DIR, "followers.svg"), followersSvg, "utf8");
  fs.writeFileSync(path.join(OUT_DIR, "profile-views.svg"), viewsSvg, "utf8");
  fs.writeFileSync(path.join(OUT_DIR, "open-source.svg"), ossSvg, "utf8");

  console.log(`Updated stats SVGs: followers=${followers}, views=${viewsStr}, repos=${publicRepos}`);
}

main();
