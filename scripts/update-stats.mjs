import fs from "node:fs";
import path from "node:path";

const USERNAME = "RotnoDas";
const OUT_DIR = path.resolve("assets/stats");
fs.mkdirSync(OUT_DIR, { recursive: true });

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

const LANG_COLORS = {
  JavaScript: "#F7DF1E",
  TypeScript: "#3178C6",
  Python: "#38BDF8",
  HTML: "#F97316",
  CSS: "#A78BFA",
  "C++": "#58A6FF",
  Dart: "#22D3EE",
  "Jupyter Notebook": "#F59E0B",
  Shell: "#10DC86",
  Other: "#64748B",
};

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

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

async function fetchContributionsGraphQL() {
  if (!process.env.GITHUB_TOKEN) return null;
  const query = `query($login: String!) {
    user(login: $login) {
      contributionsCollection {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }
    }
  }`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "User-Agent": "RotnoDas-Profile-Stats",
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });
  if (!res.ok) return null;
  const json = await res.json();
  const cal = json?.data?.user?.contributionsCollection?.contributionCalendar;
  if (!cal?.weeks) return null;
  const days = [];
  for (const w of cal.weeks) {
    for (const d of w.contributionDays) {
      days.push({ date: d.date, count: d.contributionCount });
    }
  }
  return { total: cal.totalContributions, days };
}

async function fetchContributionsPublic() {
  const res = await fetch(`https://github.com/users/${USERNAME}/contributions`, {
    headers: { "User-Agent": "RotnoDas-Profile-Stats" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for contributions`);
  const html = await res.text();

  const headerMatch = html.match(/([\d,]+)\s+contributions\s+in\s+the\s+last\s+year/i);
  const totalFromHeader = headerMatch ? Number(headerMatch[1].replace(/,/g, "")) : 0;

  // Map component ID -> date
  const idToDate = new Map();
  const tdRegex = /<td[^>]*id="(contribution-day-component[^"]+)"[^>]*data-date="(\d{4}-\d{2}-\d{2})"[^>]*>/g;
  let m;
  while ((m = tdRegex.exec(html)) !== null) {
    idToDate.set(m[1], m[2]);
  }
  // Fallback ordering where data-date comes before id
  const tdRegexAlt = /<td[^>]*data-date="(\d{4}-\d{2}-\d{2})"[^>]*id="(contribution-day-component[^"]+)"[^>]*>/g;
  while ((m = tdRegexAlt.exec(html)) !== null) {
    idToDate.set(m[2], m[1]);
  }

  // Map component ID -> count from tool-tip
  const dateCount = new Map();
  const tipRegex = /<tool-tip[^>]*for="(contribution-day-component[^"]+)"[^>]*>([^<]+)<\/tool-tip>/g;
  while ((m = tipRegex.exec(html)) !== null) {
    const date = idToDate.get(m[1]);
    if (!date) continue;
    const text = m[2].trim();
    const numMatch = text.match(/^(\d+)\s+contribution/i);
    const count = numMatch ? Number(numMatch[1]) : 0;
    dateCount.set(date, count);
  }

  const days = [...dateCount.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, count }));

  const summed = days.reduce((acc, d) => acc + d.count, 0);
  return { total: Math.max(totalFromHeader, summed), days };
}

function analyzeDays(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longestStreak = 0;
  let running = 0;
  let activeDays = 0;
  const weekdayTotals = [0, 0, 0, 0, 0, 0, 0];
  const monthMap = new Map();

  for (const d of sorted) {
    if (d.count > 0) {
      activeDays++;
      running++;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
    const dt = new Date(`${d.date}T00:00:00Z`);
    weekdayTotals[dt.getUTCDay()] += d.count;
    const ym = d.date.slice(0, 7);
    monthMap.set(ym, (monthMap.get(ym) || 0) + d.count);
  }

  // Current streak (counting backwards from latest day; allow today = 0 if yesterday > 0)
  let currentStreak = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    if (sorted[i].count > 0) {
      currentStreak++;
    } else if (i === sorted.length - 1) {
      continue;
    } else {
      break;
    }
  }

  const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  let peakDayIdx = 0;
  for (let i = 1; i < 7; i++) {
    if (weekdayTotals[i] > weekdayTotals[peakDayIdx]) peakDayIdx = i;
  }

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthly = [...monthMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([ym, count]) => ({
      ym,
      label: monthNames[Number(ym.slice(5, 7)) - 1],
      count,
    }));

  let peakMonth = { label: "—", count: 0 };
  for (const mo of monthly) {
    if (mo.count >= peakMonth.count) peakMonth = mo;
  }

  return {
    longestStreak,
    currentStreak,
    activeDays,
    peakWeekday: weekdayNames[peakDayIdx],
    monthly,
    peakMonth,
  };
}

function buildSmoothPath(points) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function makeStatPill({ width, label, value, accent, accentBg, iconSvg, valueWidth, ariaLabel }) {
  const h = 38;
  const rx = 19;
  const badgeH = 24;
  const badgeY = (h - badgeH) / 2;
  const badgeX = width - valueWidth - 8;
  const badgeCenterX = badgeX + valueWidth / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${h}" viewBox="0 0 ${width} ${h}" role="img" aria-label="${esc(ariaLabel)}">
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
  <text x="37" y="23.2" fill="#9FB0C3" font-family="${FONT}" font-size="12.5" font-weight="600" letter-spacing="0.1">${esc(label)}</text>
  <rect x="${badgeX}" y="${badgeY}" width="${valueWidth}" height="${badgeH}" rx="12" fill="${accentBg}" stroke="${accent}" stroke-opacity="0.45" stroke-width="1"/>
  <text x="${badgeCenterX}" y="23.2" text-anchor="middle" fill="#F0F6FC" font-family="${FONT}" font-size="12" font-weight="700">${esc(value)}</text>
</svg>
`;
}

function makeAnalyticsDashboard({
  totalContributions,
  publicRepos,
  totalStars,
  yearsActive,
  longestStreak,
  activeDays,
  peakWeekday,
  monthly,
  peakMonth,
  topLanguages,
}) {
  // KPI card helper
  function kpiCard(x, y, { label, value, sub, accent, icon }) {
    return `
  <g transform="translate(${x}, ${y})">
    <rect x="0.5" y="0.5" width="191" height="85" rx="16" fill="url(#cardBg)" stroke="#283445" stroke-width="1.1"/>
    <rect x="0.5" y="0.5" width="191" height="85" rx="16" fill="${accent}" fill-opacity="0.035"/>
    <rect x="14" y="15" width="34" height="34" rx="10" fill="${accent}" fill-opacity="0.13" stroke="${accent}" stroke-opacity="0.35" stroke-width="1"/>
    <g transform="translate(23, 24)">${icon}</g>
    <text x="58" y="27" fill="#8B949E" font-family="${MONO}" font-size="9.8" font-weight="600" letter-spacing="0.7">${esc(label)}</text>
    <text x="58" y="51" fill="#F8FAFC" font-family="${FONT}" font-size="22" font-weight="800">${esc(value)}</text>
    <text x="15" y="73" fill="#7D8590" font-family="${FONT}" font-size="11">${esc(sub)}</text>
  </g>`;
  }

  // Build 12-month area chart
  const chartLeft = 42;
  const chartRight = 464;
  const chartTop = 68;
  const chartBottom = 184;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;

  const maxVal = Math.max(10, ...monthly.map((m) => m.count));
  const yCeiling = Math.ceil(maxVal / 10) * 10;
  const stepX = monthly.length > 1 ? chartW / (monthly.length - 1) : chartW;

  const pts = monthly.map((m, idx) => {
    const x = chartLeft + idx * stepX;
    const ratio = m.count / yCeiling;
    const y = chartBottom - ratio * (chartH - 12);
    return { x, y, ...m };
  });

  // Clamp Bezier control points inside chart bounds so smooth spline never dips below baseline
  let linePath = "";
  if (pts.length > 1) {
    linePath = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = Math.min(chartBottom, Math.max(chartTop, p1.y + (p2.y - p0.y) / 6));
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = Math.min(chartBottom, Math.max(chartTop, p2.y - (p3.y - p1.y) / 6));
      linePath += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
  }
  const areaPath =
    pts.length > 1
      ? `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${chartBottom} L ${pts[0].x.toFixed(1)} ${chartBottom} Z`
      : "";

  const yTicks = [0, Math.round(yCeiling / 2), yCeiling];
  const gridLinesSvg = yTicks
    .map((tick) => {
      const y = chartBottom - (tick / yCeiling) * (chartH - 12);
      return `
      <line x1="${chartLeft}" y1="${y.toFixed(1)}" x2="${chartRight}" y2="${y.toFixed(1)}" stroke="#212A38" stroke-dasharray="3 4" stroke-width="1"/>
      <text x="${chartLeft - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#6E7681" font-family="${MONO}" font-size="9.5">${tick}</text>`;
    })
    .join("");

  const peakPt = pts.reduce((best, p) => (p.count >= best.count ? p : best), pts[0] || { x: 250, y: 120, count: 0, label: "" });
  const peakBadgeX = Math.min(Math.max(peakPt.x - 28, chartLeft), chartRight - 56);
  const peakBadgeY = Math.max(50, peakPt.y - 26);

  const dotsAndLabelsSvg = pts
    .map((p) => {
      const isPeak = p.ym === peakPt.ym && p.count > 0;
      const dot = isPeak
        ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="7" fill="#10DC86" fill-opacity="0.22"/>
           <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="#10DC86" stroke="#0D1117" stroke-width="1.5"/>`
        : `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.7" fill="#00E5FF" stroke="#0D1117" stroke-width="1.2"/>`;
      return `
      ${dot}
      <text x="${p.x.toFixed(1)}" y="203" text-anchor="middle" fill="${isPeak ? "#E6EDF3" : "#7D8590"}" font-family="${MONO}" font-size="9.5" font-weight="${isPeak ? "700" : "500"}">${esc(p.label)}</text>`;
    })
    .join("");

  // Language distribution panel (Right card width=304)
  const barX = 18;
  const barW = 268;
  let segCursor = 0;
  const segRects = topLanguages
    .map((l, idx) => {
      const w = idx === topLanguages.length - 1 ? Math.max(4, barW - segCursor) : Math.max(4, Math.round((l.pct / 100) * barW));
      const rect = `<rect x="${barX + segCursor}" y="56" width="${w}" height="9" fill="${l.color}"/>`;
      segCursor += w;
      return rect;
    })
    .join("");

  const langRowsSvg = topLanguages
    .map((l, idx) => {
      const rowY = 86 + idx * 25;
      const trackW = 112;
      const fillW = Math.max(6, Math.round((l.pct / 100) * trackW));
      return `
      <g transform="translate(18, ${rowY})">
        <circle cx="5" cy="-3.5" r="3.8" fill="${l.color}"/>
        <text x="16" y="0" fill="#E6EDF3" font-family="${FONT}" font-size="12" font-weight="600">${esc(l.name)}</text>
        <rect x="114" y="-7.5" width="${trackW}" height="6" rx="3" fill="#1B2330"/>
        <rect x="114" y="-7.5" width="${fillW}" height="6" rx="3" fill="${l.color}" fill-opacity="0.85"/>
        <text x="268" y="0" text-anchor="end" fill="#9FB0C3" font-family="${MONO}" font-size="11" font-weight="600">${l.pct.toFixed(1)}%</text>
      </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="404" viewBox="0 0 820 404" role="img" aria-label="GitHub Engineering Metrics Dashboard for RotnoDas">
  <defs>
    <linearGradient id="cardBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#151C26"/>
      <stop offset="100%" stop-color="#0E131B"/>
    </linearGradient>
    <linearGradient id="lineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#58A6FF"/>
      <stop offset="50%" stop-color="#00E5FF"/>
      <stop offset="100%" stop-color="#10DC86"/>
    </linearGradient>
    <linearGradient id="areaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#10DC86" stop-opacity="0.30"/>
      <stop offset="65%" stop-color="#00E5FF" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#0E131B" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="glowChart" cx="15%" cy="0%" r="60%">
      <stop offset="0%" stop-color="#10DC86" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glowLang" cx="85%" cy="0%" r="65%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="clipChartCard"><rect x="0" y="0" width="486" height="222" rx="18"/></clipPath>
    <clipPath id="clipLangCard"><rect x="0" y="0" width="304" height="222" rx="18"/></clipPath>
    <clipPath id="clipLangBar"><rect x="${barX}" y="56" width="${barW}" height="9" rx="4.5"/></clipPath>
  </defs>

  <!-- ROW 1: 4 LIVE KPI TELEMETRY CARDS -->
  ${kpiCard(8, 8, {
    label: "CONTRIBUTIONS",
    value: `${totalContributions}+`,
    sub: "Last 12 months on GitHub",
    accent: "#10DC86",
    icon: `<path d="M9.5 1 2.8 9.2h4.7L6.5 15l6.7-8.2H8.5L9.5 1z" fill="#10DC86" fill-opacity="0.25" stroke="#10DC86" stroke-width="1.4" stroke-linejoin="round"/>`,
  })}
  ${kpiCard(212, 8, {
    label: "PUBLIC REPOS",
    value: String(publicRepos),
    sub: "100% original repositories",
    accent: "#00E5FF",
    icon: `<path d="M3 2.5A1.5 1.5 0 0 1 4.5 1h8A1.5 1.5 0 0 1 14 2.5v11A1.5 1.5 0 0 1 12.5 15h-8A1.5 1.5 0 0 1 3 13.5v-11z" fill="none" stroke="#00E5FF" stroke-width="1.4"/><line x1="6" y1="5" x2="11" y2="5" stroke="#00E5FF" stroke-width="1.3" stroke-linecap="round"/><line x1="6" y1="8.2" x2="11" y2="8.2" stroke="#00E5FF" stroke-width="1.3" stroke-linecap="round"/>`,
  })}
  ${kpiCard(416, 8, {
    label: "LONGEST STREAK",
    value: `${longestStreak} Days`,
    sub: `${activeDays} active coding days`,
    accent: "#58A6FF",
    icon: `<path d="M8.4 1.2C8.8 4.4 6 6.2 6 9a3 3 0 0 0 6 0c0-2.6-1.8-4.7-3.6-7.8z" fill="#58A6FF" fill-opacity="0.24" stroke="#58A6FF" stroke-width="1.4" stroke-linejoin="round"/>`,
  })}
  ${kpiCard(620, 8, {
    label: "STARS EARNED",
    value: String(totalStars),
    sub: `${yearsActive}+ years shipping on GitHub`,
    accent: "#F5C542",
    icon: `<path d="M8 1.4 9.9 5.3l4.3.6-3.1 3 .7 4.3L8 11.1 4.2 13.2l.7-4.3-3.1-3 4.3-.6L8 1.4z" fill="#F5C542" fill-opacity="0.24" stroke="#F5C542" stroke-width="1.35" stroke-linejoin="round"/>`,
  })}

  <!-- ROW 2 LEFT: 12-MONTH CONTRIBUTION VELOCITY CHART -->
  <g transform="translate(8, 108)">
    <g clip-path="url(#clipChartCard)">
      <rect width="486" height="222" fill="url(#cardBg)"/>
      <rect width="486" height="222" fill="url(#glowChart)"/>
    </g>
    <rect x="0.5" y="0.5" width="485" height="221" rx="17.5" fill="none" stroke="#283445" stroke-width="1.15"/>
    <circle cx="24" cy="27" r="4.5" fill="#10DC86">
      <animate attributeName="opacity" values="1;0.35;1" dur="2.2s" repeatCount="indefinite"/>
    </circle>
    <text x="36" y="31.5" fill="#F0F6FC" font-family="${FONT}" font-size="14.5" font-weight="700">Contribution Velocity</text>
    <rect x="378" y="16" width="90" height="21" rx="10.5" fill="#10DC86" fill-opacity="0.12" stroke="#10DC86" stroke-opacity="0.35" stroke-width="1"/>
    <text x="423" y="30" text-anchor="middle" fill="#10DC86" font-family="${MONO}" font-size="9.5" font-weight="700">12 MONTHS</text>

    ${gridLinesSvg}
    <path d="${areaPath}" fill="url(#areaGrad)"/>
    <path d="${linePath}" fill="none" stroke="url(#lineGrad)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    ${dotsAndLabelsSvg}

    <!-- Peak month callout -->
    <rect x="${peakBadgeX.toFixed(1)}" y="${peakBadgeY.toFixed(1)}" width="56" height="19" rx="9.5" fill="#102721" stroke="#10DC86" stroke-opacity="0.65" stroke-width="1"/>
    <text x="${(peakBadgeX + 28).toFixed(1)}" y="${(peakBadgeY + 13).toFixed(1)}" text-anchor="middle" fill="#10DC86" font-family="${MONO}" font-size="9.5" font-weight="700">${peakPt.count} max</text>
  </g>

  <!-- ROW 2 RIGHT: TOP LANGUAGES DISTRIBUTION -->
  <g transform="translate(508, 108)">
    <g clip-path="url(#clipLangCard)">
      <rect width="304" height="222" fill="url(#cardBg)"/>
      <rect width="304" height="222" fill="url(#glowLang)"/>
    </g>
    <rect x="0.5" y="0.5" width="303" height="221" rx="17.5" fill="none" stroke="#283445" stroke-width="1.15"/>
    <circle cx="24" cy="27" r="4.5" fill="#A78BFA"/>
    <text x="36" y="31.5" fill="#F0F6FC" font-family="${FONT}" font-size="14.5" font-weight="700">Top Languages</text>
    <rect x="216" y="16" width="70" height="21" rx="10.5" fill="#A78BFA" fill-opacity="0.12" stroke="#A78BFA" stroke-opacity="0.35" stroke-width="1"/>
    <text x="251" y="30" text-anchor="middle" fill="#A78BFA" font-family="${MONO}" font-size="9.5" font-weight="700">${publicRepos} REPOS</text>

    <g clip-path="url(#clipLangBar)">
      <rect x="${barX}" y="56" width="${barW}" height="9" fill="#1B2330"/>
      ${segRects}
    </g>

    ${langRowsSvg}
  </g>

  <!-- ROW 3: COMPACT LIVE INSIGHTS STRIP -->
  <g transform="translate(8, 344)">
    <rect x="0.5" y="0.5" width="803" height="51" rx="15" fill="url(#cardBg)" stroke="#283445" stroke-width="1.1"/>
    <line x1="268" y1="13" x2="268" y2="39" stroke="#232D3C" stroke-width="1"/>
    <line x1="536" y1="13" x2="536" y2="39" stroke="#232D3C" stroke-width="1"/>

    <!-- Insight 1 -->
    <circle cx="26" cy="26" r="4" fill="#00E5FF"/>
    <text x="38" y="30" fill="#8B949E" font-family="${FONT}" font-size="12">Peak Day:</text>
    <text x="102" y="30" fill="#F0F6FC" font-family="${FONT}" font-size="12.5" font-weight="700">${esc(peakWeekday)}</text>

    <!-- Insight 2 -->
    <circle cx="294" cy="26" r="4" fill="#58A6FF"/>
    <text x="306" y="30" fill="#8B949E" font-family="${FONT}" font-size="12">Peak Month:</text>
    <text x="384" y="30" fill="#F0F6FC" font-family="${FONT}" font-size="12.5" font-weight="700">${esc(peakMonth.label)} (${peakMonth.count})</text>

    <!-- Insight 3 -->
    <circle cx="562" cy="26" r="4" fill="#10DC86">
      <animate attributeName="opacity" values="1;0.3;1" dur="2.2s" repeatCount="indefinite"/>
    </circle>
    <text x="574" y="30" fill="#8B949E" font-family="${FONT}" font-size="12">Telemetry:</text>
    <text x="640" y="30" fill="#10DC86" font-family="${MONO}" font-size="11.2" font-weight="700">AUTO-SYNC · UTC+6</text>
  </g>
</svg>
`;
}

function makeGalagaTopHud({ totalContributions, activeDays, longestStreak }) {
  const score = String(totalContributions).padStart(6, "0");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="52" viewBox="0 0 820 52" role="img" aria-label="Galaga Contribution Arcade HUD — Score ${totalContributions}">
  <defs>
    <linearGradient id="hudBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#161E2C"/>
      <stop offset="78%" stop-color="#0C111B"/>
      <stop offset="100%" stop-color="#000000"/>
    </linearGradient>
    <linearGradient id="neonRule" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.15"/>
      <stop offset="30%" stop-color="#00E5FF" stop-opacity="0.75"/>
      <stop offset="55%" stop-color="#A78BFA" stop-opacity="0.8"/>
      <stop offset="80%" stop-color="#10DC86" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.15"/>
    </linearGradient>
  </defs>

  <path d="M 0.75 16 Q 0.75 0.75 16 0.75 L 804 0.75 Q 819.25 0.75 819.25 16 L 819.25 52 L 0.75 52 Z" fill="url(#hudBg)" stroke="#283548" stroke-width="1.15"/>
  <rect x="1" y="50.5" width="818" height="1.5" fill="url(#neonRule)"/>

  <!-- Arcade Cabinet LEDs -->
  <circle cx="22" cy="25" r="4" fill="#FF5F56"/>
  <circle cx="36" cy="25" r="4" fill="#FFBD2E"/>
  <circle cx="50" cy="25" r="4" fill="#10DC86"/>

  <!-- Mini Pixel Galaga Fighter -->
  <g transform="translate(68, 16)">
    <rect x="7" y="0" width="2" height="4" fill="#E6EDF3"/>
    <rect x="5" y="4" width="6" height="4" fill="#E6EDF3"/>
    <rect x="2" y="8" width="12" height="4" fill="#E6EDF3"/>
    <rect x="0" y="10" width="3" height="6" fill="#58A6FF"/>
    <rect x="13" y="10" width="3" height="6" fill="#58A6FF"/>
    <rect x="6" y="7" width="4" height="3" fill="#FF4B4B"/>
    <rect x="4" y="12" width="2" height="3" fill="#FF4B4B"/>
    <rect x="10" y="12" width="2" height="3" fill="#FF4B4B"/>
  </g>

  <text x="95" y="29" fill="#00E5FF" font-family="${MONO}" font-size="11.5" font-weight="700" letter-spacing="1">1UP · ROTNODAS</text>

  <!-- Center Live Arcade Telemetry -->
  <text x="342" y="29" text-anchor="middle" fill="#7D8590" font-family="${MONO}" font-size="10.5" font-weight="700" letter-spacing="0.8">HIGH SCORE</text>
  <text x="415" y="29" text-anchor="middle" fill="#F5C542" font-family="${MONO}" font-size="12.5" font-weight="800" letter-spacing="1.4">${score}</text>
  <text x="530" y="29" text-anchor="middle" fill="#9FB0C3" font-family="${MONO}" font-size="10.5" font-weight="600" letter-spacing="0.8">STREAK ${longestStreak}D · ${activeDays}D ACTIVE</text>

  <!-- Right Blinking Live Badge -->
  <rect x="698" y="13.5" width="104" height="23" rx="11.5" fill="#10DC86" fill-opacity="0.12" stroke="#10DC86" stroke-opacity="0.45" stroke-width="1"/>
  <circle cx="712" cy="25" r="3.2" fill="#10DC86">
    <animate attributeName="opacity" values="1;0.2;1" dur="1.4s" repeatCount="indefinite"/>
  </circle>
  <text x="756" y="28.8" text-anchor="middle" fill="#10DC86" font-family="${MONO}" font-size="10" font-weight="700" letter-spacing="0.8">LIVE ARCADE</text>
</svg>
`;
}

function makeContribution3DLandscape({ days, totalContributions, activeDays, peakMonth }) {
  // Organize days into Sunday-aligned weeks (up to 53 weeks)
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const weeks = [];
  let currentWeek = new Array(7).fill(null);

  for (const d of sorted) {
    const dt = new Date(`${d.date}T00:00:00Z`);
    const dow = dt.getUTCDay();
    if (dow === 0 && currentWeek.some((c) => c !== null)) {
      weeks.push(currentWeek);
      currentWeek = new Array(7).fill(null);
    }
    currentWeek[dow] = d;
  }
  if (currentWeek.some((c) => c !== null)) {
    weeks.push(currentWeek);
  }
  const grid = weeks.slice(-53);
  const numWeeks = grid.length;

  // Isometric projection parameters (fitted inside 804x396 dark-glass viewport)
  const wx = 11.4;
  const wy = 3.15;
  const dx = -12.2;
  const dy = 5.1;

  // Center the 53x7 parallelogram cleanly inside x=[8..812]
  const minRelX = 6 * dx; // -73.2
  const maxRelX = (numWeeks - 1) * wx; // ~592.8
  const spanX = maxRelX - minRelX;
  const originX = 410 - spanX / 2 - minRelX;
  const originY = 128;

  const project = (w, d) => ({
    x: originX + w * wx + d * dx,
    y: originY + w * wy + d * dy,
  });

  // Base holographic plinth corners
  const p0 = project(-0.85, -0.85);
  const p1 = project(numWeeks - 0.15, -0.85);
  const p2 = project(numWeeks - 0.15, 6.85);
  const p3 = project(-0.85, 6.85);
  const plinthDepth = 10;

  const plinthSvg = `
  <!-- Holographic 3D Base Plinth -->
  <polygon points="${p3.x.toFixed(1)},${(p3.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4 + plinthDepth).toFixed(1)}" fill="#0C1320" stroke="#1E2B3E" stroke-width="0.9"/>
  <polygon points="${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4 + plinthDepth).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth).toFixed(1)}" fill="#080D16" stroke="#1B2638" stroke-width="0.9"/>
  <polygon points="${p0.x.toFixed(1)},${(p0.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4).toFixed(1)}" fill="#0E1523" stroke="url(#plinthRim)" stroke-width="1.2"/>`;

  // Color palette by contribution tier (Top, Left-Front, Right-Front)
  function tierPalette(count) {
    if (count <= 0) return { top: "#182130", left: "#111824", right: "#0C111B", stroke: "#202B3D" };
    if (count <= 2) return { top: "#3B82F6", left: "#2563EB", right: "#1D4ED8", stroke: "#60A5FA" };
    if (count <= 5) return { top: "#22D3EE", left: "#06B6D4", right: "#0284C7", stroke: "#67E8F9" };
    if (count <= 12) return { top: "#10DC86", left: "#059669", right: "#047857", stroke: "#6EE7B7" };
    return { top: "#6EE7B7", left: "#10DC86", right: "#0D9488", stroke: "#CCFBF1" };
  }

  const vx1 = wx * 0.43;
  const vy1 = wy * 0.43;
  const vx2 = dx * 0.43;
  const vy2 = dy * 0.43;

  let barsSvg = "";
  let bestDay = { count: 0, x: 410, y: 120, date: "" };

  for (let w = 0; w < numWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const cell = grid[w][d];
      const count = cell ? cell.count : 0;
      const { x: cx, y: cy } = project(w, d);
      const h = count <= 0 ? 3.5 : Math.min(72, 11 + Math.pow(count, 0.62) * 11.5);
      const pal = tierPalette(count);

      const b0x = cx - vx1 - vx2, b0y = cy - vy1 - vy2;
      const b1x = cx + vx1 - vx2, b1y = cy + vy1 - vy2;
      const b2x = cx + vx1 + vx2, b2y = cy + vy1 + vy2;
      const b3x = cx - vx1 + vx2, b3y = cy - vy1 + vy2;

      const t0y = b0y - h;
      const t1y = b1y - h;
      const t2y = b2y - h;
      const t3y = b3y - h;

      if (count > bestDay.count) {
        bestDay = { count, x: cx, y: cy - h, date: cell?.date || "" };
      }

      const strokeAttr = count > 0 ? ` stroke="${pal.stroke}" stroke-opacity="0.32" stroke-width="0.55"` : ` stroke="${pal.stroke}" stroke-opacity="0.45" stroke-width="0.45"`;

      barsSvg += `<polygon points="${b3x.toFixed(1)},${b3y.toFixed(1)} ${b2x.toFixed(1)},${b2y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)} ${b3x.toFixed(1)},${t3y.toFixed(1)}" fill="${pal.left}"/>`;
      barsSvg += `<polygon points="${b2x.toFixed(1)},${b2y.toFixed(1)} ${b1x.toFixed(1)},${b1y.toFixed(1)} ${b1x.toFixed(1)},${t1y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)}" fill="${pal.right}"/>`;
      barsSvg += `<polygon points="${b0x.toFixed(1)},${t0y.toFixed(1)} ${b1x.toFixed(1)},${t1y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)} ${b3x.toFixed(1)},${t3y.toFixed(1)}" fill="${pal.top}"${strokeAttr}/>`;
    }
  }

  // Month labels cleanly placed along the bottom-front edge (skip partial leading duplicate month at w=0)
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let lastMonth = grid[0]?.find((c) => c !== null)
    ? Number(grid[0].find((c) => c !== null).date.slice(5, 7)) - 1
    : -1;
  let monthLabelsSvg = "";
  for (let w = 1; w < numWeeks; w++) {
    const firstValid = grid[w].find((c) => c !== null);
    if (!firstValid) continue;
    const m = Number(firstValid.date.slice(5, 7)) - 1;
    if (m !== lastMonth && w < numWeeks - 1) {
      lastMonth = m;
      const pt = project(w, 8.3);
      monthLabelsSvg += `<text x="${pt.x.toFixed(1)}" y="${pt.y.toFixed(1)}" text-anchor="middle" fill="#7D8590" font-family="${MONO}" font-size="9.2" font-weight="600">${monthNames[m]}</text>`;
    }
  }

  // Peak day floating callout beacon
  const beaconX = Math.min(Math.max(bestDay.x, 96), 720);
  const beaconY = Math.max(66, bestDay.y - 26);
  const peakCalloutSvg =
    bestDay.count > 0
      ? `
  <line x1="${bestDay.x.toFixed(1)}" y1="${(bestDay.y - 4).toFixed(1)}" x2="${bestDay.x.toFixed(1)}" y2="${(beaconY + 18).toFixed(1)}" stroke="#6EE7B7" stroke-opacity="0.65" stroke-dasharray="2 2" stroke-width="1"/>
  <circle cx="${bestDay.x.toFixed(1)}" cy="${(bestDay.y - 3).toFixed(1)}" r="3.2" fill="#6EE7B7"/>
  <rect x="${(beaconX - 52).toFixed(1)}" y="${(beaconY - 2).toFixed(1)}" width="104" height="20" rx="10" fill="#0D241E" stroke="#10DC86" stroke-opacity="0.7" stroke-width="1"/>
  <text x="${beaconX.toFixed(1)}" y="${(beaconY + 11.5).toFixed(1)}" text-anchor="middle" fill="#6EE7B7" font-family="${MONO}" font-size="9.5" font-weight="700">PEAK · ${bestDay.count} / DAY</text>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="398" viewBox="0 0 820 398" role="img" aria-label="Isometric 3D Contribution Landscape — ${totalContributions} contributions across 52 weeks">
  <defs>
    <linearGradient id="isoBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#131B28"/>
      <stop offset="50%" stop-color="#0C121D"/>
      <stop offset="100%" stop-color="#090D16"/>
    </linearGradient>
    <radialGradient id="isoGlowL" cx="14%" cy="18%" r="55%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#090D16" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="isoGlowR" cx="84%" cy="82%" r="58%">
      <stop offset="0%" stop-color="#10DC86" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#090D16" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="plinthRim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#58A6FF" stop-opacity="0.5"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.5"/>
    </linearGradient>
    <clipPath id="isoClip"><rect x="8" y="6" width="804" height="386" rx="18"/></clipPath>
  </defs>

  <g clip-path="url(#isoClip)">
    <rect x="8" y="6" width="804" height="386" fill="url(#isoBg)"/>
    <rect x="8" y="6" width="804" height="386" fill="url(#isoGlowL)"/>
    <rect x="8" y="6" width="804" height="386" fill="url(#isoGlowR)"/>
  </g>
  <rect x="8.6" y="6.6" width="802.8" height="384.8" rx="17.4" fill="none" stroke="#283548" stroke-width="1.15"/>

  <!-- Viewport Top Bar -->
  <circle cx="30" cy="30" r="4.5" fill="#A78BFA"/>
  <text x="43" y="34.5" fill="#F0F6FC" font-family="${FONT}" font-size="14.5" font-weight="700">Isometric 3D Contribution Terrain</text>

  <!-- Right Live Telemetry Chips -->
  <rect x="520" y="19" width="132" height="22" rx="11" fill="#10DC86" fill-opacity="0.12" stroke="#10DC86" stroke-opacity="0.38" stroke-width="1"/>
  <text x="586" y="33.2" text-anchor="middle" fill="#10DC86" font-family="${MONO}" font-size="9.8" font-weight="700">${totalContributions} CONTRIBUTIONS</text>

  <rect x="662" y="19" width="132" height="22" rx="11" fill="#A78BFA" fill-opacity="0.12" stroke="#A78BFA" stroke-opacity="0.38" stroke-width="1"/>
  <text x="728" y="33.2" text-anchor="middle" fill="#C4B5FD" font-family="${MONO}" font-size="9.8" font-weight="700">${activeDays} ACTIVE DAYS</text>

  <!-- 3D Isometric Cityscape -->
  ${plinthSvg}
  ${barsSvg}
  ${monthLabelsSvg}
  ${peakCalloutSvg}

  <!-- Bottom Elevation Legend -->
  <line x1="28" y1="354" x2="792" y2="354" stroke="#1D2737" stroke-width="1"/>
  <text x="30" y="375" fill="#7D8590" font-family="${MONO}" font-size="10" font-weight="600" letter-spacing="0.6">ELEVATION</text>
  <rect x="106" y="366.5" width="11" height="11" rx="3" fill="#182130" stroke="#2A374C" stroke-width="0.8"/>
  <rect x="123" y="366.5" width="11" height="11" rx="3" fill="#3B82F6"/>
  <rect x="140" y="366.5" width="11" height="11" rx="3" fill="#22D3EE"/>
  <rect x="157" y="366.5" width="11" height="11" rx="3" fill="#10DC86"/>
  <rect x="174" y="366.5" width="11" height="11" rx="3" fill="#6EE7B7"/>
  <text x="193" y="375" fill="#7D8590" font-family="${MONO}" font-size="9.8" font-weight="600">PEAK</text>

  <text x="790" y="375" text-anchor="end" fill="#8B949E" font-family="${MONO}" font-size="10" font-weight="600" letter-spacing="0.6">52-WEEK ISOMETRIC PROJECTION  ·  PEAK MONTH: ${esc(peakMonth.label.toUpperCase())}</text>
</svg>
`;
}

async function main() {
  let followers = 7;
  let publicRepos = 43;
  let totalStars = 12;
  let yearsActive = 3;
  let views = "224";
  let topLanguages = [
    { name: "JavaScript", pct: 50.0, color: LANG_COLORS.JavaScript },
    { name: "HTML", pct: 20.0, color: LANG_COLORS.HTML },
    { name: "Python", pct: 10.0, color: LANG_COLORS.Python },
    { name: "CSS", pct: 7.5, color: LANG_COLORS.CSS },
    { name: "C++", pct: 7.5, color: LANG_COLORS["C++"] },
  ];

  try {
    const user = await fetchJson(`https://api.github.com/users/${USERNAME}`);
    if (typeof user.followers === "number") followers = user.followers;
    if (typeof user.public_repos === "number") publicRepos = user.public_repos;
    if (user.created_at) {
      const yrs = Math.max(1, Math.floor((Date.now() - new Date(user.created_at).getTime()) / (365.25 * 86400 * 1000)));
      yearsActive = yrs;
    }
  } catch (err) {
    console.warn("GitHub User API fallback:", err.message);
  }

  try {
    const repos = await fetchJson(`https://api.github.com/users/${USERNAME}/repos?per_page=100&sort=updated`);
    if (Array.isArray(repos) && repos.length > 0) {
      totalStars = repos.reduce((s, r) => s + (r.stargazers_count || 0), 0);
      const langCounts = new Map();
      let langTotal = 0;
      for (const r of repos) {
        if (r.fork || !r.language) continue;
        langCounts.set(r.language, (langCounts.get(r.language) || 0) + 1);
        langTotal++;
      }
      if (langTotal > 0) {
        const sortedLangs = [...langCounts.entries()].sort((a, b) => b[1] - a[1]);
        const top4 = sortedLangs.slice(0, 4);
        const restCount = sortedLangs.slice(4).reduce((s, [, c]) => s + c, 0);
        const combined = [...top4];
        if (restCount > 0) {
          const fifthName = sortedLangs.length === 5 ? sortedLangs[4][0] : "Other";
          combined.push([fifthName, restCount]);
        }
        topLanguages = combined.map(([name, count]) => ({
          name,
          pct: (count / langTotal) * 100,
          color: LANG_COLORS[name] || LANG_COLORS.Other,
        }));
      }
    }
  } catch (err) {
    console.warn("GitHub Repos API fallback:", err.message);
  }

  try {
    const liveViews = await fetchKomarevViews();
    if (liveViews) views = liveViews;
  } catch (err) {
    console.warn("Komarev fallback:", err.message);
  }

  let contribData = null;
  try {
    contribData = (await fetchContributionsGraphQL()) || (await fetchContributionsPublic());
  } catch (err) {
    console.warn("Contributions fallback:", err.message);
  }

  const totalContributions = contribData?.total || 409;
  const analyzed = analyzeDays(contribData?.days || []);

  // 1. Write 3 telemetry stat pills
  const followersStr = String(followers);
  const followersValW = Math.max(34, followersStr.length * 9 + 18);
  fs.writeFileSync(
    path.join(OUT_DIR, "followers.svg"),
    makeStatPill({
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
    }),
    "utf8"
  );

  const viewsStr = `${views}+`;
  const viewsValW = Math.max(46, viewsStr.length * 8.5 + 16);
  fs.writeFileSync(
    path.join(OUT_DIR, "profile-views.svg"),
    makeStatPill({
      width: 132 + viewsValW,
      label: "Profile Views",
      value: viewsStr,
      accent: "#58A6FF",
      accentBg: "rgba(88, 166, 255, 0.14)",
      valueWidth: viewsValW,
      ariaLabel: `Profile Views: ${viewsStr}`,
      iconSvg: `<path d="M1 8s2.8-4.8 7-4.8S15 8 15 8s-2.8 4.8-7 4.8S1 8 1 8z" fill="none" stroke="#58A6FF" stroke-width="1.5" stroke-linejoin="round"/>
    <circle cx="8" cy="8" r="2.2" fill="#58A6FF"/>`,
    }),
    "utf8"
  );

  const ossVal = `Active · ${publicRepos}`;
  const ossValW = Math.max(78, ossVal.length * 7.4 + 18);
  fs.writeFileSync(
    path.join(OUT_DIR, "open-source.svg"),
    makeStatPill({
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
    }),
    "utf8"
  );

  // 2. Write GitHub Engineering Metrics Dashboard SVG
  const dashboardSvg = makeAnalyticsDashboard({
    totalContributions,
    publicRepos,
    totalStars,
    yearsActive,
    longestStreak: analyzed.longestStreak,
    activeDays: analyzed.activeDays,
    peakWeekday: analyzed.peakWeekday,
    monthly: analyzed.monthly,
    peakMonth: analyzed.peakMonth,
    topLanguages,
  });
  fs.writeFileSync(path.join(OUT_DIR, "github-analytics.svg"), dashboardSvg, "utf8");

  // 3. Write Live Galaga Arcade Top HUD SVG
  const galagaTopSvg = makeGalagaTopHud({
    totalContributions,
    activeDays: analyzed.activeDays,
    longestStreak: analyzed.longestStreak,
  });
  fs.writeFileSync(path.join(OUT_DIR, "galaga-top.svg"), galagaTopSvg, "utf8");

  // 4. Write Bespoke Isometric 3D Contribution Landscape SVG
  const contrib3dSvg = makeContribution3DLandscape({
    days: contribData?.days || [],
    totalContributions,
    activeDays: analyzed.activeDays,
    peakMonth: analyzed.peakMonth,
  });
  fs.writeFileSync(path.join(OUT_DIR, "contribution-3d.svg"), contrib3dSvg, "utf8");

  console.log(
    `Updated stats, analytics, arcade HUD & 3D landscape SVGs: contribs=${totalContributions}, repos=${publicRepos}, stars=${totalStars}, streak=${analyzed.longestStreak}d, activeDays=${analyzed.activeDays}, peakDay=${analyzed.peakWeekday}, peakMonth=${analyzed.peakMonth.label}(${analyzed.peakMonth.count})`
  );
}

main();
