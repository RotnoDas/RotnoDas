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

function makeCyberArcadeGame({ days, totalContributions, activeDays, longestStreak }) {
  const score = String(totalContributions).padStart(6, "0");
  const shieldPct = Math.min(99, Math.max(72, Math.round(70 + (activeDays / 365) * 100)));

  // Organize real days into Sunday-aligned weeks (up to 53 weeks)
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
  if (currentWeek.some((c) => c !== null)) weeks.push(currentWeek);
  const grid = weeks.slice(-53);
  const numWeeks = grid.length;

  // Grid geometry inside 820x392 AAA arcade cockpit viewport
  const cellW = 10.6;
  const cellH = 10.6;
  const pitchX = 13.75;
  const pitchY = 14.5;
  const gridW = (numWeeks - 1) * pitchX + cellW;
  const startX = Math.round((820 - gridW) / 2);
  const startY = 124;

  // Color & HP tier by contribution intensity (Lightness / Brightness = Armor HP!)
  // Lvl 1 (1-2): 1 HP (#818CF8)
  // Lvl 2 (3-5): 2 HP (#22D3EE -> #818CF8)
  // Lvl 3 (6-12): 3 HP (#10DC86 -> #22D3EE -> #818CF8)
  // Lvl 4 (13+): 4 HP (#6EE7B7 -> #10DC86 -> #22D3EE -> #818CF8)
  const TIER_FILLS = ["", "#818CF8", "#22D3EE", "#10DC86", "#6EE7B7"];
  const TIER_STROKES = ["", "#C7D2FE", "#A5F3FC", "#A7F3D0", "#FFFFFF"];

  function getTier(count) {
    if (count <= 0) return 0;
    if (count <= 2) return 1;
    if (count <= 5) return 2;
    if (count <= 12) return 3;
    return 4;
  }

  // Group all active blocks by intensity tier (Tier 1 -> Tier 2 -> Tier 3 -> Tier 4!)
  // Within each tier, sweep column-by-column (alternating L->R on odd tiers, R->L on even tiers like real arcade waves!)
  const tierGroups = { 1: [], 2: [], 3: [], 4: [] };
  for (let w = 0; w < numWeeks; w++) {
    for (let d = 6; d >= 0; d--) {
      const c = grid[w][d];
      if (!c || c.count <= 0) continue;
      const tier = getTier(c.count);
      tierGroups[tier].push({
        w,
        d,
        tier,
        hp: tier,
        count: c.count,
        x: startX + w * pitchX,
        y: startY + d * pitchY,
        cx: startX + w * pitchX + cellW / 2,
        cy: startY + d * pitchY + cellH / 2,
      });
    }
  }

  // Build sequential 4-tier attack wave list
  const orderedBlocks = [];
  for (let tier = 1; tier <= 4; tier++) {
    const arr = tierGroups[tier];
    if (tier % 2 === 1) {
      // Left -> Right, bottom -> top
      arr.sort((a, b) => (a.w !== b.w ? a.w - b.w : b.d - a.d));
    } else {
      // Right -> Left, bottom -> top (smooth zig-zag sweeping!)
      arr.sort((a, b) => (a.w !== b.w ? b.w - a.w : b.d - a.d));
    }
    orderedBlocks.push(...arr);
  }

  if (orderedBlocks.length === 0) {
    orderedBlocks.push({
      w: 26,
      d: 3,
      tier: 1,
      hp: 1,
      count: 1,
      x: 405,
      y: startY + 3 * pitchY,
      cx: 410,
      cy: startY + 3 * pitchY + cellH / 2,
    });
  }

  // Build exact combat timeline across all 4 intensity tiers (32s total wave cycle)
  const totalDur = 32;
  const combatFrac = 0.895;
  const timelineEvents = [];
  const tierTimeBounds = { 1: null, 2: null, 3: null, 4: null };
  let cursor = 0.45;
  let prevX = orderedBlocks[0].cx;

  for (let i = 0; i < orderedBlocks.length; i++) {
    const blk = orderedBlocks[i];
    if (!tierTimeBounds[blk.tier]) {
      tierTimeBounds[blk.tier] = { startU: cursor, endU: cursor };
    }
    const dist = Math.abs(blk.cx - prevX);
    if (dist > 1) {
      const moveUnits = 0.35 + Math.min(2.4, (dist / 730) * 3.8);
      timelineEvents.push({ type: "move", fromX: prevX, toX: blk.cx, startU: cursor, endU: cursor + moveUnits });
      cursor += moveUnits;
      prevX = blk.cx;
    }

    // Fire `blk.hp` rapid plasma hits into this block (stepping down its color tier on every hit!)
    for (let hitNum = 1; hitNum <= blk.hp; hitNum++) {
      const shotUnits = blk.hp === 1 ? 0.95 : 0.78;
      timelineEvents.push({
        type: "shot",
        blk,
        hitNum,
        isKill: hitNum === blk.hp,
        remainingHpAfter: blk.hp - hitNum,
        startU: cursor,
        endU: cursor + shotUnits,
      });
      cursor += shotUnits;
    }
    tierTimeBounds[blk.tier].endU = cursor;
  }

  const totalUnits = Math.max(1, cursor);
  const uToT = (u) => (u / totalUnits) * combatFrac;

  // Record every hit timestamp per block for multi-hit color degradation & final destruction
  const blockHitsMap = new Map();
  const shipKT = ["0"];
  const shipVals = [`${orderedBlocks[0].cx.toFixed(1)} 288`];

  const boltKT = ["0"];
  const boltOp = ["0"];
  const boltPos = [`${orderedBlocks[0].cx.toFixed(1)} 264`];

  const muzKT = ["0"];
  const muzOp = ["0"];
  const muzPos = [`${orderedBlocks[0].cx.toFixed(1)} 263`];

  const ringKT = ["0"];
  const ringOp = ["0"];
  const ringR = ["3"];
  const ringCX = [orderedBlocks[0].cx.toFixed(1)];
  const ringCY = [orderedBlocks[0].cy.toFixed(1)];

  const topScorePopups = [];
  const muzzleY = 263;
  const eps = 0.00035;

  let lastShipT = 0;
  let lastBoltT = 0;
  let lastMuzT = 0;
  let lastRingT = 0;

  function pushTrack(ktArr, lastRef, t, cb) {
    const clamped = Math.min(0.9985, Math.max(lastRef + 0.00008, t));
    ktArr.push(clamped.toFixed(5));
    cb();
    return clamped;
  }

  for (const ev of timelineEvents) {
    if (ev.type === "move") {
      const t0 = uToT(ev.startU);
      const t1 = uToT(ev.endU);
      lastShipT = pushTrack(shipKT, lastShipT, t0, () => shipVals.push(`${ev.fromX.toFixed(1)} 288`));
      lastShipT = pushTrack(shipKT, lastShipT, t1, () => shipVals.push(`${ev.toX.toFixed(1)} 288`));
    } else if (ev.type === "shot") {
      const { blk, hitNum, isKill, remainingHpAfter } = ev;
      const durU = ev.endU - ev.startU;
      const tFire = uToT(ev.startU);
      const tHit = uToT(ev.startU + durU * 0.56);
      const tBurstEnd = uToT(ev.startU + durU * 0.96);

      const key = `${blk.w}-${blk.d}`;
      if (!blockHitsMap.has(key)) blockHitsMap.set(key, []);
      blockHitsMap.get(key).push({ hitNum, isKill, remainingHpAfter, tFire, tHit });

      if (tFire > lastShipT + 0.00015) {
        lastShipT = pushTrack(shipKT, lastShipT, tFire, () => shipVals.push(`${blk.cx.toFixed(1)} 288`));
      }

      // Nose-cannon starburst muzzle flash
      const tMuzEnd = uToT(ev.startU + durU * 0.25);
      lastMuzT = pushTrack(muzKT, lastMuzT, tFire - eps, () => {
        muzOp.push("0");
        muzPos.push(`${blk.cx.toFixed(1)} ${muzzleY}`);
      });
      lastMuzT = pushTrack(muzKT, lastMuzT, tFire, () => {
        muzOp.push("1");
        muzPos.push(`${blk.cx.toFixed(1)} ${muzzleY}`);
      });
      lastMuzT = pushTrack(muzKT, lastMuzT, tMuzEnd, () => {
        muzOp.push("0");
        muzPos.push(`${blk.cx.toFixed(1)} ${muzzleY}`);
      });

      // Realistic tapered plasma lance flying straight from muzzle to target block
      lastBoltT = pushTrack(boltKT, lastBoltT, tFire - eps, () => {
        boltOp.push("0");
        boltPos.push(`${blk.cx.toFixed(1)} ${muzzleY}`);
      });
      lastBoltT = pushTrack(boltKT, lastBoltT, tFire, () => {
        boltOp.push("1");
        boltPos.push(`${blk.cx.toFixed(1)} ${muzzleY}`);
      });
      lastBoltT = pushTrack(boltKT, lastBoltT, tHit, () => {
        boltOp.push("1");
        boltPos.push(`${blk.cx.toFixed(1)} ${blk.cy.toFixed(1)}`);
      });
      lastBoltT = pushTrack(boltKT, lastBoltT, tHit + eps, () => {
        boltOp.push("0");
        boltPos.push(`${blk.cx.toFixed(1)} ${blk.cy.toFixed(1)}`);
      });

      // Expanding impact ring (larger ring on kill vs armor-crack hit)
      const maxR = isKill ? (blk.tier >= 3 ? "24" : "18") : "12";
      lastRingT = pushTrack(ringKT, lastRingT, tHit - eps, () => {
        ringOp.push("0");
        ringR.push("3");
        ringCX.push(blk.cx.toFixed(1));
        ringCY.push(blk.cy.toFixed(1));
      });
      lastRingT = pushTrack(ringKT, lastRingT, tHit, () => {
        ringOp.push("1");
        ringR.push("5");
        ringCX.push(blk.cx.toFixed(1));
        ringCY.push(blk.cy.toFixed(1));
      });
      lastRingT = pushTrack(ringKT, lastRingT, tBurstEnd, () => {
        ringOp.push("0");
        ringR.push(maxR);
        ringCX.push(blk.cx.toFixed(1));
        ringCY.push(blk.cy.toFixed(1));
      });

      if (isKill && blk.count >= 8) {
        topScorePopups.push({ blk, tHit });
      }
    }
  }

  // Return starfighter smoothly to center for victory banner, then back to first target for next loop
  lastShipT = pushTrack(shipKT, lastShipT, combatFrac, () => shipVals.push(`${prevX.toFixed(1)} 288`));
  lastShipT = pushTrack(shipKT, lastShipT, 0.925, () => shipVals.push("410 288"));
  lastShipT = pushTrack(shipKT, lastShipT, 0.968, () => shipVals.push("410 288"));
  shipKT.push("1");
  shipVals.push(`${orderedBlocks[0].cx.toFixed(1)} 288`);

  boltKT.push("1"); boltOp.push("0"); boltPos.push(`${orderedBlocks[0].cx.toFixed(1)} ${muzzleY}`);
  muzKT.push("1"); muzOp.push("0"); muzPos.push(`${orderedBlocks[0].cx.toFixed(1)} ${muzzleY}`);
  ringKT.push("1"); ringOp.push("0"); ringR.push("3"); ringCX.push(orderedBlocks[0].cx.toFixed(1)); ringCY.push(orderedBlocks[0].cy.toFixed(1));

  // Build live HUD Target Tier indicator (shows LVL 1 VIOLET -> LVL 2 CYAN -> LVL 3 EMERALD -> LVL 4 BOSS!)
  const tierLabels = [
    { tier: 1, text: "TARGET: LVL 1", color: "#A5B4FC" },
    { tier: 2, text: "TARGET: LVL 2", color: "#67E8F9" },
    { tier: 3, text: "TARGET: LVL 3", color: "#6EE7B7" },
    { tier: 4, text: "TARGET: BOSS", color: "#FDE047" },
  ];
  let tierHudSvg = "";
  for (const tl of tierLabels) {
    const b = tierTimeBounds[tl.tier];
    if (!b) continue;
    const tS = Math.max(0, uToT(b.startU));
    const tE = Math.min(0.895, uToT(b.endU));
    const kt =
      tS <= 0.001
        ? `0;${tE.toFixed(5)};${Math.min(0.99, tE + 0.002).toFixed(5)};1`
        : `0;${Math.max(0.0005, tS - 0.001).toFixed(5)};${tS.toFixed(5)};${tE.toFixed(5)};${Math.min(0.99, tE + 0.002).toFixed(5)};1`;
    const vals = tS <= 0.001 ? "1;1;0;0" : "0;0;1;1;0;0";
    tierHudSvg += `<text x="598" y="32.5" text-anchor="middle" fill="${tl.color}" font-family="${MONO}" font-size="9.2" font-weight="800" letter-spacing="0.7" opacity="${tS <= 0.001 ? "1" : "0"}">${tl.text}<animate attributeName="opacity" values="${vals}" keyTimes="${kt}" dur="${totalDur}s" repeatCount="indefinite"/></text>`;
  }

  // Scrolling 2-layer warp starfield
  let starsSvg = "";
  for (let i = 0; i < 40; i++) {
    const sx = 24 + ((i * 211 + 37) % 772);
    const sy0 = 64 + ((i * 79) % 245);
    const r = (i % 5 === 0 ? 1.4 : i % 3 === 0 ? 0.95 : 0.6).toFixed(2);
    const col = i % 7 === 0 ? "#67E8F9" : i % 11 === 0 ? "#F472B6" : i % 13 === 0 ? "#A7F3D0" : "#E2E8F0";
    const dur = (i % 2 === 0 ? 5.5 + (i % 5) * 1.1 : 9.5 + (i % 4) * 1.4).toFixed(1);
    const op = i % 3 === 0 ? "0.7" : "0.35";
    starsSvg += `<circle cx="${sx}" cy="${sy0}" r="${r}" fill="${col}" opacity="${op}"><animate attributeName="cy" values="62;332" dur="${dur}s" begin="-${((i * 1.1) % Number(dur)).toFixed(1)}s" repeatCount="indefinite"/></circle>`;
  }

  // Synthwave perspective floor trench grid behind the starfighter
  let trenchSvg = "";
  for (let row = 0; row < 5; row++) {
    const y = 250 + row * 19;
    const op = (0.06 + row * 0.035).toFixed(3);
    trenchSvg += `<line x1="20" y1="${y}" x2="800" y2="${y}" stroke="#00E5FF" stroke-opacity="${op}" stroke-width="0.9"/>`;
  }
  for (let k = -6; k <= 6; k++) {
    const topX = 410 + k * 54;
    const botX = 410 + k * 92;
    trenchSvg += `<line x1="${topX}" y1="244" x2="${botX}" y2="334" stroke="#EC4899" stroke-opacity="0.11" stroke-width="0.8"/>`;
  }

  // Render static empty base grid + multi-hit color-degrading active contribution blocks!
  let baseGridSvg = "";
  let activeBlocksSvg = "";
  for (let w = 0; w < numWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const x = startX + w * pitchX;
      const y = startY + d * pitchY;
      baseGridSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cellW}" height="${cellH}" rx="2.6" fill="#0C1422" stroke="#182438" stroke-opacity="0.52" stroke-width="0.65"/>`;

      const cell = grid[w][d];
      const count = cell ? cell.count : 0;
      if (count > 0) {
        const tier = getTier(count);
        const hits = blockHitsMap.get(`${w}-${d}`) || [];
        const killHit = hits[hits.length - 1];
        const tKill = killHit ? killHit.tHit : combatFrac;
        const tKillPre = Math.max(0.0005, tKill - 0.0009);
        const tKillGone = Math.min(0.968, tKill + 0.0022);
        const ktOpacity = `0;${tKillPre.toFixed(5)};${tKillGone.toFixed(5)};0.976;1`;

        // Build discrete step-down fill colors on every armor hit!
        // e.g. Tier 4: Mint -> Emerald (hit 1) -> Cyan (hit 2) -> Violet (hit 3) -> Destroyed (hit 4)
        let fillAnimSvg = "";
        if (hits.length > 1) {
          const fKT = ["0"];
          const fVals = [TIER_FILLS[tier]];
          for (let hIdx = 0; hIdx < hits.length - 1; hIdx++) {
            const hEv = hits[hIdx];
            const nextColor = TIER_FILLS[Math.max(1, hEv.remainingHpAfter)];
            fKT.push(hEv.tHit.toFixed(5));
            fVals.push(nextColor);
          }
          fKT.push("0.975");
          fVals.push(TIER_FILLS[tier]);
          fillAnimSvg = `<animate attributeName="fill" calcMode="discrete" values="${fVals.join(";")}" keyTimes="${fKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>`;
        }

        // Build white hit-flash keyframes across ALL hits on this block!
        const flKT = ["0"];
        const flVals = ["0"];
        let lastFlT = 0;
        for (const hEv of hits) {
          const p0 = Math.max(lastFlT + 0.0001, hEv.tHit - 0.0007);
          const p1 = Math.max(p0 + 0.0001, hEv.tHit);
          const p2 = Math.min(0.97, p1 + 0.0022);
          flKT.push(p0.toFixed(5), p1.toFixed(5), p2.toFixed(5));
          flVals.push("0", "0.92", "0");
          lastFlT = p2;
        }
        flKT.push("1");
        flVals.push("0");

        activeBlocksSvg += `<g>`;
        activeBlocksSvg += `<animate attributeName="opacity" values="1;1;0;0;1" keyTimes="${ktOpacity}" dur="${totalDur}s" repeatCount="indefinite"/>`;
        if (tier >= 3) {
          // Outer armor glow disappears after first armor crack!
          const firstCrack = hits[0]?.tHit || tKill;
          const gKT = `0;${Math.max(0.0005, firstCrack - 0.0008).toFixed(5)};${Math.min(0.968, firstCrack + 0.001).toFixed(5)};0.975;1`;
          activeBlocksSvg += `<rect x="${(x - 1.4).toFixed(1)}" y="${(y - 1.4).toFixed(1)}" width="${(cellW + 2.8).toFixed(1)}" height="${(cellH + 2.8).toFixed(1)}" rx="3.7" fill="${TIER_FILLS[tier]}" fill-opacity="0.26"><animate attributeName="opacity" values="1;1;0;0;1" keyTimes="${gKT}" dur="${totalDur}s" repeatCount="indefinite"/></rect>`;
        }
        activeBlocksSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cellW}" height="${cellH}" rx="2.6" fill="${TIER_FILLS[tier]}" stroke="${TIER_STROKES[tier]}" stroke-opacity="0.7" stroke-width="0.75">${fillAnimSvg}</rect>`;
        if (tier === 4) {
          // Inner white core gem cracks away after first hit
          const firstCrack = hits[0]?.tHit || tKill;
          const cKT = `0;${Math.max(0.0005, firstCrack - 0.0008).toFixed(5)};${Math.min(0.968, firstCrack + 0.001).toFixed(5)};0.975;1`;
          activeBlocksSvg += `<rect x="${(x + 2.8).toFixed(1)}" y="${(y + 2.8).toFixed(1)}" width="5" height="5" rx="1.2" fill="#FFFFFF" fill-opacity="0.82"><animate attributeName="opacity" values="1;1;0;0;1" keyTimes="${cKT}" dur="${totalDur}s" repeatCount="indefinite"/></rect>`;
        }
        activeBlocksSvg += `</g>`;

        // Crisp white armor-hit flash on every single impact (1..4 hits!)
        activeBlocksSvg += `<rect x="${(x - 1.5).toFixed(1)}" y="${(y - 1.5).toFixed(1)}" width="${(cellW + 3).toFixed(1)}" height="${(cellH + 3).toFixed(1)}" rx="3.5" fill="#FFFFFF" opacity="0"><animate attributeName="opacity" values="${flVals.join(";")}" keyTimes="${flKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/></rect>`;
      }
    }
  }

  // Floating golden score popups on big Level 3/4 boss kills
  const popupsSvg = topScorePopups
    .sort((a, b) => b.blk.count - a.blk.count)
    .slice(0, 12)
    .map(({ blk, tHit }) => {
      const t0 = Math.max(0.001, tHit - 0.0008);
      const tEnd = Math.min(0.96, tHit + 0.036);
      const kt = `0;${t0.toFixed(5)};${tHit.toFixed(5)};${tEnd.toFixed(5)};1`;
      const tag = blk.tier === 4 ? `+${blk.count} CRIT!` : `+${blk.count}`;
      return `<text x="${blk.cx.toFixed(1)}" y="${(blk.cy - 6).toFixed(1)}" text-anchor="middle" fill="#FDE047" font-family="${MONO}" font-size="11" font-weight="800" opacity="0">
        ${tag}
        <animate attributeName="opacity" values="0;0;1;0;0" keyTimes="${kt}" dur="${totalDur}s" repeatCount="indefinite"/>
        <animate attributeName="y" values="${(blk.cy - 5).toFixed(1)};${(blk.cy - 5).toFixed(1)};${(blk.cy - 8).toFixed(1)};${(blk.cy - 30).toFixed(1)};${(blk.cy - 30).toFixed(1)}" keyTimes="${kt}" dur="${totalDur}s" repeatCount="indefinite"/>
      </text>`;
    })
    .join("");

  // Shield meter segments (8 segments)
  const litSegs = Math.round((shieldPct / 100) * 8);
  let shieldBarSvg = "";
  for (let s = 0; s < 8; s++) {
    const col = s < litSegs ? (s < 3 ? "#00E5FF" : "#10DC86") : "#1B2639";
    shieldBarSvg += `<rect x="${206 + s * 8}" y="25" width="5.5" height="9" rx="1.5" fill="${col}"/>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="392" viewBox="0 0 820 392" role="img" aria-label="Galaga Cyber-Arcade — 4-Tier Intensity Multi-Hit Contribution Battle (${activeDays} active days, ${totalContributions} contributions)">
  <defs>
    <linearGradient id="cabBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#060A14"/>
      <stop offset="50%" stop-color="#0A1121"/>
      <stop offset="100%" stop-color="#04070E"/>
    </linearGradient>
    <linearGradient id="hudTopBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#172235"/>
      <stop offset="100%" stop-color="#0B111E"/>
    </linearGradient>
    <linearGradient id="hudBotBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#09101C"/>
      <stop offset="100%" stop-color="#151F30"/>
    </linearGradient>
    <radialGradient id="arcadePink" cx="14%" cy="28%" r="46%">
      <stop offset="0%" stop-color="#EC4899" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#04070E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="arcadeCyan" cx="86%" cy="76%" r="52%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#04070E" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cabRim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.65"/>
      <stop offset="50%" stop-color="#EC4899" stop-opacity="0.5"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.65"/>
    </linearGradient>
    <linearGradient id="neonDivider" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.1"/>
      <stop offset="28%" stop-color="#00E5FF" stop-opacity="0.8"/>
      <stop offset="50%" stop-color="#EC4899" stop-opacity="0.85"/>
      <stop offset="72%" stop-color="#10DC86" stop-opacity="0.8"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.1"/>
    </linearGradient>
    <linearGradient id="laserGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="30%" stop-color="#67E8F9"/>
      <stop offset="70%" stop-color="#10DC86" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="plasmaAura" cx="50%" cy="30%" r="60%">
      <stop offset="0%" stop-color="#67E8F9" stop-opacity="0.55"/>
      <stop offset="55%" stop-color="#10DC86" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="railGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0"/>
      <stop offset="20%" stop-color="#00E5FF" stop-opacity="0.4"/>
      <stop offset="50%" stop-color="#10DC86" stop-opacity="0.7"/>
      <stop offset="80%" stop-color="#EC4899" stop-opacity="0.4"/>
      <stop offset="100%" stop-color="#EC4899" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="bossHpGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#EC4899"/>
      <stop offset="100%" stop-color="#F59E0B"/>
    </linearGradient>
    <pattern id="crtLines" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="1" fill="#FFFFFF" fill-opacity="0.035"/>
    </pattern>
    <clipPath id="cabClip">
      <path d="M 28 6 L 792 6 L 812 26 L 812 366 L 792 386 L 28 386 L 8 366 L 8 26 Z"/>
    </clipPath>
    <clipPath id="arenaClip"><rect x="8" y="60" width="804" height="276"/></clipPath>
  </defs>

  <!-- Unified Chamfered Sci-Fi Cyber-Arcade Cabinet -->
  <g clip-path="url(#cabClip)">
    <rect x="8" y="6" width="804" height="380" fill="url(#cabBg)"/>
    <rect x="8" y="6" width="804" height="380" fill="url(#arcadePink)"/>
    <rect x="8" y="6" width="804" height="380" fill="url(#arcadeCyan)"/>

    <!-- Top Cockpit HUD Plate -->
    <rect x="8" y="6" width="804" height="54" fill="url(#hudTopBg)"/>
    <path d="M 310 6 L 510 6 L 494 58 L 326 58 Z" fill="#0B1324" stroke="#283A54" stroke-width="1"/>
    <rect x="8" y="59" width="804" height="1.6" fill="url(#neonDivider)"/>

    <!-- Playfield Arena -->
    <g clip-path="url(#arenaClip)">
      ${starsSvg}
      ${trenchSvg}
      <rect x="8" y="60" width="804" height="276" fill="url(#crtLines)"/>

      <!-- Boss Mothership Squadron (HP drains across all 4 intensity tiers!) -->
      <g>
        <animateTransform attributeName="transform" type="translate" values="170 86;650 86;170 86" keyTimes="0;0.5;1" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" dur="14s" repeatCount="indefinite"/>
        <animate attributeName="opacity" values="1;1;0;0;1" keyTimes="0;0.892;0.904;0.974;1" dur="${totalDur}s" repeatCount="indefinite"/>
        <rect x="-26" y="-18" width="52" height="4.5" rx="2.2" fill="#1E293B" stroke="#334155" stroke-width="0.6"/>
        <rect x="-25.5" y="-17.5" width="51" height="3.5" rx="1.7" fill="url(#bossHpGrad)">
          <animate attributeName="width" values="51;0;0;51" keyTimes="0;0.895;0.976;1" dur="${totalDur}s" repeatCount="indefinite"/>
        </rect>
        <ellipse cx="0" cy="4" rx="34" ry="8" fill="#EC4899" fill-opacity="0.18"/>
        <path d="M -18 2 Q 0 -13 18 2 Z" fill="#A78BFA" fill-opacity="0.72" stroke="#F3E8FF" stroke-width="1"/>
        <ellipse cx="0" cy="3.5" rx="26" ry="6" fill="#1E1B4B" stroke="#EC4899" stroke-width="1.35"/>
        <circle cx="-13" cy="3.5" r="2" fill="#00E5FF"><animate attributeName="opacity" values="1;0.2;1" dur="0.6s" repeatCount="indefinite"/></circle>
        <circle cx="0" cy="4.2" r="2.2" fill="#FDE047"><animate attributeName="opacity" values="0.2;1;0.2" dur="0.6s" repeatCount="indefinite"/></circle>
        <circle cx="13" cy="3.5" r="2" fill="#10DC86"><animate attributeName="opacity" values="1;0.2;1" dur="0.6s" repeatCount="indefinite"/></circle>
        <g transform="translate(-54, 4)">
          <polygon points="0,-6 -10,4 0,1 10,4" fill="#312E81" stroke="#00E5FF" stroke-width="1"/>
          <circle cx="0" cy="-1" r="1.6" fill="#EC4899"/>
        </g>
        <g transform="translate(54, 4)">
          <polygon points="0,-6 -10,4 0,1 10,4" fill="#312E81" stroke="#00E5FF" stroke-width="1"/>
          <circle cx="0" cy="-1" r="1.6" fill="#EC4899"/>
        </g>
      </g>

      <!-- Static Empty Dark Grid Slots -->
      ${baseGridSvg}

      <!-- Intensity-Armored Real Contribution Blocks (Lvl 1->4 take 1..4 hits & visibly step down colors!) -->
      ${activeBlocksSvg}

      <!-- Single Reusable Nose-Cannon Starburst Muzzle Flash -->
      <g opacity="0">
        <animate attributeName="opacity" values="${muzOp.join(";")}" keyTimes="${muzKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        <animateTransform attributeName="transform" type="translate" values="${muzPos.join(";")}" keyTimes="${muzKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        <circle cx="0" cy="0" r="10" fill="#00E5FF" fill-opacity="0.34"/>
        <path d="M 0 -10 L 2 -2 L 10 0 L 2 2 L 0 10 L -2 2 L -10 0 L -2 -2 Z" fill="#FFFFFF"/>
      </g>

      <!-- Single Reusable Realistic Tapered Plasma Lance -->
      <g opacity="0">
        <animate attributeName="opacity" values="${boltOp.join(";")}" keyTimes="${boltKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        <animateTransform attributeName="transform" type="translate" values="${boltPos.join(";")}" keyTimes="${boltKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        <ellipse cx="0" cy="12" rx="5.2" ry="18" fill="url(#plasmaAura)"/>
        <path d="M 0 -8 C 3.3 -3 3.1 7 1.3 18 L 0 34 L -1.3 18 C -3.1 7 -3.3 -3 0 -8 Z" fill="url(#laserGrad)"/>
        <ellipse cx="0" cy="-2" rx="1.8" ry="5" fill="#FFFFFF"/>
      </g>

      <!-- Single Reusable Neon Shockwave Impact Ring -->
      <g opacity="0">
        <animate attributeName="opacity" values="${ringOp.join(";")}" keyTimes="${ringKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        <circle cx="${orderedBlocks[0].cx.toFixed(1)}" cy="${orderedBlocks[0].cy.toFixed(1)}" r="4" fill="none" stroke="#6EE7B7" stroke-width="2">
          <animate attributeName="cx" values="${ringCX.join(";")}" keyTimes="${ringKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
          <animate attributeName="cy" values="${ringCY.join(";")}" keyTimes="${ringKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
          <animate attributeName="r" values="${ringR.join(";")}" keyTimes="${ringKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        </circle>
      </g>

      <!-- Floating Golden Score Popups on Peak Boss Kills -->
      ${popupsSvg}

      <!-- Wave Victory Banner -->
      <g opacity="0">
        <animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="0;0.898;0.910;0.966;0.976;1" dur="${totalDur}s" repeatCount="indefinite"/>
        <rect x="215" y="142" width="390" height="62" rx="14" fill="#07191A" fill-opacity="0.93" stroke="#10DC86" stroke-width="1.4"/>
        <text x="410" y="169" text-anchor="middle" fill="#6EE7B7" font-family="${MONO}" font-size="14.5" font-weight="800" letter-spacing="1.6">★  SECTOR CLEARED  ★</text>
        <text x="410" y="191" text-anchor="middle" fill="#E2E8F0" font-family="${MONO}" font-size="10.5" font-weight="600" letter-spacing="1">ALL 4 TIERS CLEARED · ${totalContributions} PTS</text>
      </g>

      <!-- Bottom Neon Plasma Flight Rail -->
      <rect x="40" y="314" width="740" height="1.8" fill="url(#railGrad)"/>

      <!-- Custom Cyber-Starfighter with Nose Plasma Emitter & Deflector Shield -->
      <g>
        <animateTransform attributeName="transform" type="translate" values="${shipVals.join(";")}" keyTimes="${shipKT.join(";")}" dur="${totalDur}s" repeatCount="indefinite"/>
        <path d="M -26 4 A 27 24 0 0 1 26 4" fill="none" stroke="#00E5FF" stroke-opacity="0.45" stroke-width="1.35" stroke-dasharray="6 3">
          <animate attributeName="stroke-opacity" values="0.55;0.2;0.55" dur="1.8s" repeatCount="indefinite"/>
        </path>
        <ellipse cx="0" cy="4" rx="28" ry="13" fill="#00E5FF" fill-opacity="0.14"/>
        <polygon points="-9,12 -4,12 -6.5,25" fill="#00E5FF" opacity="0.9">
          <animate attributeName="points" values="-9,12 -4,12 -6.5,25;-9,12 -4,12 -6.5,18;-9,12 -4,12 -6.5,26;-9,12 -4,12 -6.5,25" dur="0.26s" repeatCount="indefinite"/>
        </polygon>
        <polygon points="4,12 9,12 6.5,25" fill="#10DC86" opacity="0.9">
          <animate attributeName="points" values="4,12 9,12 6.5,25;4,12 9,12 6.5,18;4,12 9,12 6.5,26;4,12 9,12 6.5,25" dur="0.26s" repeatCount="indefinite"/>
        </polygon>
        <rect x="-13" y="-14" width="2.8" height="13" rx="1.2" fill="#00E5FF"/>
        <rect x="10.2" y="-14" width="2.8" height="13" rx="1.2" fill="#00E5FF"/>
        <polygon points="0,-20 -20,9 -12,13 -5,7 5,7 12,13 20,9" fill="#1E293B" stroke="#60D5FF" stroke-width="1.35" stroke-linejoin="round"/>
        <polygon points="0,-22 -5.5,9 0,13 5.5,9" fill="#F1F5F9"/>
        <circle cx="0" cy="-21.5" r="3" fill="#00E5FF" fill-opacity="0.45"/>
        <circle cx="0" cy="-21.5" r="1.6" fill="#FFFFFF"/>
        <polygon points="0,-12 -3,1 0,5 3,1" fill="#EC4899"/>
        <circle cx="-18.5" cy="8.5" r="1.7" fill="#EC4899"><animate attributeName="opacity" values="1;0.2;1" dur="0.9s" repeatCount="indefinite"/></circle>
        <circle cx="18.5" cy="8.5" r="1.7" fill="#10DC86"><animate attributeName="opacity" values="0.2;1;0.2" dur="0.9s" repeatCount="indefinite"/></circle>
      </g>
    </g>

    <!-- Bottom Integrated Arcade Control Deck -->
    <rect x="8" y="336" width="804" height="50" fill="url(#hudBotBg)"/>
    <rect x="8" y="336" width="804" height="1.3" fill="url(#neonDivider)" opacity="0.65"/>
  </g>

  <!-- Crisp Outer Chamfered Neon Cabinet Frame + Corner Accent Brackets -->
  <path d="M 28 6.7 L 792 6.7 L 811.3 26 L 811.3 366 L 792 385.3 L 28 385.3 L 8.7 366 L 8.7 26 Z" fill="none" stroke="url(#cabRim)" stroke-width="1.35"/>
  <path d="M 16 42 V 29 L 30 15 H 52 M 804 42 V 29 L 790 15 H 768 M 16 350 V 363 L 30 377 H 52 M 804 350 V 363 L 790 377 H 768" fill="none" stroke="#00E5FF" stroke-opacity="0.55" stroke-width="1.6" stroke-linecap="round"/>

  <!-- Top HUD Left: Player & Shield Meter -->
  <circle cx="34" cy="29.5" r="3.6" fill="#10DC86">
    <animate attributeName="opacity" values="1;0.3;1" dur="1.6s" repeatCount="indefinite"/>
  </circle>
  <text x="46" y="33.5" fill="#00E5FF" font-family="${MONO}" font-size="11.5" font-weight="800" letter-spacing="1">P1 · ROTNODAS</text>
  <text x="164" y="33" fill="#6E829B" font-family="${MONO}" font-size="9.5" font-weight="700">SHIELD</text>
  ${shieldBarSvg}

  <!-- Top HUD Center: Chamfered Scoreboard -->
  <text x="410" y="24" text-anchor="middle" fill="#7D8590" font-family="${MONO}" font-size="9.2" font-weight="700" letter-spacing="1.4">HIGH SCORE · COMBO x${longestStreak}</text>
  <text x="410" y="45" text-anchor="middle" fill="#FDE047" font-family="${MONO}" font-size="17" font-weight="800" letter-spacing="2.4">${score}</text>

  <!-- Top HUD Right: Live Active Target Tier Pill + 3 Neon Ship Lives -->
  <rect x="536" y="19" width="124" height="21" rx="10.5" fill="#00E5FF" fill-opacity="0.1" stroke="#00E5FF" stroke-opacity="0.38" stroke-width="1"/>
  ${tierHudSvg}
  <g transform="translate(678, 24)">
    <polygon points="6,0 0,10 6,8 12,10" fill="#00E5FF"/>
    <polygon points="22,0 16,10 22,8 28,10" fill="#10DC86"/>
    <polygon points="38,0 32,10 38,8 44,10" fill="#EC4899"/>
  </g>
  <text x="790" y="33.5" text-anchor="end" fill="#9FB0C3" font-family="${MONO}" font-size="10.2" font-weight="700">4 TIERS</text>

  <!-- Bottom Control Deck Content -->
  <text x="30" y="365" fill="#6E829B" font-family="${MONO}" font-size="9.8" font-weight="700" letter-spacing="0.8">HP TIER</text>
  <rect x="86" y="356" width="11" height="11" rx="2.6" fill="#0D1524" stroke="#263449" stroke-width="0.8"/>
  <rect x="102" y="356" width="11" height="11" rx="2.6" fill="#818CF8"/>
  <rect x="118" y="356" width="11" height="11" rx="2.6" fill="#22D3EE"/>
  <rect x="134" y="356" width="11" height="11" rx="2.6" fill="#10DC86"/>
  <rect x="150" y="356" width="11" height="11" rx="2.6" fill="#6EE7B7"/>
  <text x="169" y="365" fill="#6EE7B7" font-family="${MONO}" font-size="9.5" font-weight="700">4 HP</text>

  <!-- Center Real-Time Wave Clear Progress Bar -->
  <text x="294" y="365" text-anchor="end" fill="#6E829B" font-family="${MONO}" font-size="9.5" font-weight="700">CLEAR</text>
  <rect x="304" y="359" width="212" height="5" rx="2.5" fill="#152033"/>
  <rect x="304" y="359" width="0" height="5" rx="2.5" fill="url(#neonDivider)">
    <animate attributeName="width" values="0;212;212;0" keyTimes="0;0.895;0.976;1" dur="${totalDur}s" repeatCount="indefinite"/>
  </rect>
  <text x="526" y="365" fill="#6EE7B7" font-family="${MONO}" font-size="9.5" font-weight="700">100%</text>

  <circle cx="626" cy="361.5" r="3.2" fill="#10DC86">
    <animate attributeName="opacity" values="1;0.25;1" dur="1.8s" repeatCount="indefinite"/>
  </circle>
  <text x="790" y="365" text-anchor="end" fill="#8EA2BA" font-family="${MONO}" font-size="9.8" font-weight="700" letter-spacing="0.6">${activeDays} TARGETS · AUTO-SYNC</text>
</svg>
`;
}

function makeContribution3DLandscape({ days, totalContributions, activeDays, longestStreak, peakMonth }) {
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

  // Dramatic steep-angle isometric projection centered inside 820x474 orbital command table
  const wx = 11.2;
  const wy = 3.25;
  const dx = -13.0;
  const dy = 5.55;

  const minRelX = 6 * dx;
  const maxRelX = (numWeeks - 1) * wx;
  const spanX = maxRelX - minRelX;
  const originX = 410 - spanX / 2 - minRelX;
  const originY = 166;

  const project = (w, d) => ({
    x: originX + w * wx + d * dx,
    y: originY + w * wy + d * dy,
  });

  // 52 deep-space twinkling stars
  let starsSvg = "";
  for (let i = 0; i < 52; i++) {
    const sx = 24 + ((i * 197 + 43) % 772);
    const sy = 64 + ((i * 113 + 29) % 344);
    const r = (i % 6 === 0 ? 1.35 : i % 3 === 0 ? 0.9 : 0.55).toFixed(2);
    const col = i % 7 === 0 ? "#67E8F9" : i % 11 === 0 ? "#C4B5FD" : i % 13 === 0 ? "#6EE7B7" : "#E2E8F0";
    const dur = (2.6 + (i % 6) * 0.65).toFixed(1);
    const begin = ((i % 9) * 0.4).toFixed(1);
    const baseOp = i % 4 === 0 ? "0.7" : "0.32";
    starsSvg += `<circle cx="${sx}" cy="${sy}" r="${r}" fill="${col}" opacity="${baseOp}"><animate attributeName="opacity" values="${baseOp};0.08;${baseOp}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/></circle>`;
  }

  // Subtle orbital compass tick ruler along top inner frame
  let rulerSvg = "";
  for (let t = 0; t <= 24; t++) {
    const rx = 110 + t * 25;
    const major = t % 4 === 0;
    rulerSvg += `<line x1="${rx}" y1="60" x2="${rx}" y2="${major ? 67 : 64}" stroke="#00E5FF" stroke-opacity="${major ? "0.35" : "0.16"}" stroke-width="1"/>`;
  }

  // Dual-tier levitating holographic island geometry
  const p0 = project(-1.05, -1.05);
  const p1 = project(numWeeks + 0.05, -1.05);
  const p2 = project(numWeeks + 0.05, 7.05);
  const p3 = project(-1.05, 7.05);
  const plinthDepth = 13;
  const levGap = 24;

  // Fine holographic grid on top of floating island
  let deckGridSvg = "";
  for (let w = 0; w <= numWeeks; w += 4) {
    const a = project(w - 0.5, -0.5);
    const b = project(w - 0.5, 6.5);
    deckGridSvg += `<line x1="${a.x.toFixed(1)}" y1="${(a.y + 4).toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${(b.y + 4).toFixed(1)}" stroke="#00E5FF" stroke-opacity="0.11" stroke-width="0.7"/>`;
  }
  for (let d = 0; d <= 7; d++) {
    const a = project(-0.5, d - 0.5);
    const b = project(numWeeks - 0.5, d - 0.5);
    deckGridSvg += `<line x1="${a.x.toFixed(1)}" y1="${(a.y + 4).toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${(b.y + 4).toFixed(1)}" stroke="#A78BFA" stroke-opacity="0.11" stroke-width="0.7"/>`;
  }

  // 4 Corner Levitation Thruster Pillars connecting upper deck to hovering lower holo-frame
  const corners = [p0, p1, p2, p3];
  const levPillarsSvg = corners
    .map(
      (c) => `
    <line x1="${c.x.toFixed(1)}" y1="${(c.y + 4 + plinthDepth).toFixed(1)}" x2="${c.x.toFixed(1)}" y2="${(c.y + 4 + plinthDepth + levGap).toFixed(1)}" stroke="#00E5FF" stroke-opacity="0.45" stroke-dasharray="2 2" stroke-width="1"/>
    <circle cx="${c.x.toFixed(1)}" cy="${(c.y + 4 + plinthDepth + levGap).toFixed(1)}" r="2.6" fill="#00E5FF" fill-opacity="0.75">
      <animate attributeName="opacity" values="0.9;0.3;0.9" dur="2.2s" repeatCount="indefinite"/>
    </circle>`
    )
    .join("");

  const plinthSvg = `
  <!-- Perspective Orbital Radar Rings beneath floating island -->
  <g opacity="0.55">
    <ellipse cx="410" cy="285" rx="345" ry="92" fill="none" stroke="#00E5FF" stroke-opacity="0.16" stroke-dasharray="6 6" stroke-width="1"/>
    <ellipse cx="410" cy="285" rx="255" ry="66" fill="none" stroke="#A78BFA" stroke-opacity="0.2" stroke-width="1"/>
    <ellipse cx="410" cy="285" rx="165" ry="42" fill="none" stroke="#10DC86" stroke-opacity="0.16" stroke-dasharray="3 5" stroke-width="0.9"/>
  </g>

  <!-- Floating Lower Holographic Levitation Ring -->
  <polygon points="${p0.x.toFixed(1)},${(p0.y + 4 + plinthDepth + levGap).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4 + plinthDepth + levGap).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth + levGap).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4 + plinthDepth + levGap).toFixed(1)}" fill="url(#underGlow)" fill-opacity="0.38" stroke="url(#holoRim)" stroke-opacity="0.45" stroke-width="1"/>
  ${levPillarsSvg}

  <!-- Upper Translucent Obsidian Glass Island Deck -->
  <polygon points="${p3.x.toFixed(1)},${(p3.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4 + plinthDepth).toFixed(1)}" fill="url(#slabLeft)" stroke="#1E3B5C" stroke-width="0.95"/>
  <polygon points="${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4 + plinthDepth).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth).toFixed(1)}" fill="url(#slabRight)" stroke="#162D47" stroke-width="0.95"/>
  <polygon points="${p0.x.toFixed(1)},${(p0.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4).toFixed(1)}" fill="#091120" fill-opacity="0.94" stroke="url(#holoRim)" stroke-width="1.45"/>
  ${deckGridSvg}`;

  function tierIds(count) {
    if (count <= 0) return { tier: 0, top: "#131C2D", left: "#0D1422", right: "#090E18", stroke: "#1E2D44", spine: null };
    if (count <= 2) return { tier: 1, top: "#818CF8", left: "url(#t1L)", right: "url(#t1R)", stroke: "#C7D2FE", spine: "#A5B4FC" };
    if (count <= 5) return { tier: 2, top: "#22D3EE", left: "url(#t2L)", right: "url(#t2R)", stroke: "#A5F3FC", spine: "#67E8F9" };
    if (count <= 12) return { tier: 3, top: "#10DC86", left: "url(#t3L)", right: "url(#t3R)", stroke: "#A7F3D0", spine: "#6EE7B7" };
    return { tier: 4, top: "#A7F3D0", left: "url(#t4L)", right: "url(#t4R)", stroke: "#FFFFFF", spine: "#FFFFFF" };
  }

  const vx1 = wx * 0.42;
  const vy1 = wy * 0.42;
  const vx2 = dx * 0.42;
  const vy2 = dy * 0.42;

  let barsSvg = "";
  const allActive = [];

  for (let w = 0; w < numWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const cell = grid[w][d];
      const count = cell ? cell.count : 0;
      const { x: cx, y: cy } = project(w, d);
      const h = count <= 0 ? 3.2 : Math.min(88, 12 + Math.pow(count, 0.65) * 13);
      const pal = tierIds(count);

      const b0x = cx - vx1 - vx2, b0y = cy - vy1 - vy2;
      const b1x = cx + vx1 - vx2, b1y = cy + vy1 - vy2;
      const b2x = cx + vx1 + vx2, b2y = cy + vy1 + vy2;
      const b3x = cx - vx1 + vx2, b3y = cy - vy1 + vy2;

      const t0y = b0y - h;
      const t1y = b1y - h;
      const t2y = b2y - h;
      const t3y = b3y - h;

      if (count > 0) {
        allActive.push({ count, x: cx, y: cy - h, baseY: cy, date: cell?.date || "", tier: pal.tier });
      }

      const topStroke = count > 0 ? ` stroke="${pal.stroke}" stroke-opacity="0.78" stroke-width="0.7"` : ` stroke="${pal.stroke}" stroke-opacity="0.42" stroke-width="0.45"`;

      barsSvg += `<polygon points="${b3x.toFixed(1)},${b3y.toFixed(1)} ${b2x.toFixed(1)},${b2y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)} ${b3x.toFixed(1)},${t3y.toFixed(1)}" fill="${pal.left}"/>`;
      barsSvg += `<polygon points="${b2x.toFixed(1)},${b2y.toFixed(1)} ${b1x.toFixed(1)},${b1y.toFixed(1)} ${b1x.toFixed(1)},${t1y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)}" fill="${pal.right}"/>`;
      barsSvg += `<polygon points="${b0x.toFixed(1)},${t0y.toFixed(1)} ${b1x.toFixed(1)},${t1y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)} ${b3x.toFixed(1)},${t3y.toFixed(1)}" fill="${pal.top}"${topStroke}/>`;

      if (count >= 4 && pal.spine) {
        barsSvg += `<line x1="${b2x.toFixed(1)}" y1="${t2y.toFixed(1)}" x2="${b2x.toFixed(1)}" y2="${b2y.toFixed(1)}" stroke="${pal.spine}" stroke-opacity="0.55" stroke-width="0.8"/>`;
      }
    }
  }

  // Rising volumetric plasma shafts + orbiting halo ring on peak crystal spires
  const topPeaks = [...allActive].sort((a, b) => b.count - a.count).slice(0, 4);
  let beamsSvg = "";
  topPeaks.forEach((pk, idx) => {
    const beamH = idx === 0 ? 64 : 40;
    const beamW = idx === 0 ? 7 : 4.2;
    const dur = (2.2 + idx * 0.5).toFixed(1);
    beamsSvg += `
    <rect x="${(pk.x - beamW / 2).toFixed(1)}" y="${(pk.y - beamH).toFixed(1)}" width="${beamW}" height="${beamH}" fill="url(#beamGrad)" opacity="0.62">
      <animate attributeName="opacity" values="0.72;0.24;0.72" dur="${dur}s" repeatCount="indefinite"/>
    </rect>`;
    if (idx === 0) {
      beamsSvg += `
      <ellipse cx="${pk.x.toFixed(1)}" cy="${(pk.y - 3).toFixed(1)}" rx="15" ry="5.5" fill="none" stroke="#6EE7B7" stroke-opacity="0.75" stroke-width="1.2" stroke-dasharray="6 3">
        <animate attributeName="rx" values="12;19;12" dur="2.8s" repeatCount="indefinite"/>
        <animate attributeName="stroke-opacity" values="0.85;0.25;0.85" dur="2.8s" repeatCount="indefinite"/>
      </ellipse>`;
    }
  });

  // Dual-axis isometric labels: Months (Jan-Dec) + Day markers (Mon / Wed / Fri)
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
      const pt = project(w, 9.6);
      monthLabelsSvg += `<text x="${pt.x.toFixed(1)}" y="${(pt.y + 16).toFixed(1)}" text-anchor="middle" fill="#6E85A3" font-family="${MONO}" font-size="9.2" font-weight="700">${monthNames[m]}</text>`;
    }
  }
  const dayMarkers = [
    { d: 1, label: "MON" },
    { d: 3, label: "WED" },
    { d: 5, label: "FRI" },
  ];
  const dayLabelsSvg = dayMarkers
    .map(({ d, label }) => {
      const pt = project(numWeeks + 1.8, d);
      return `<text x="${(pt.x + 10).toFixed(1)}" y="${(pt.y + 14).toFixed(1)}" fill="#6E85A3" font-family="${MONO}" font-size="8.6" font-weight="700">${label}</text>`;
    })
    .join("");

  // Primary Peak Floating Holographic HUD Callout
  const bestDay = topPeaks[0] || { count: 0, x: 410, y: 120 };
  const beaconX = Math.min(Math.max(bestDay.x, 118), 700);
  const beaconY = Math.max(76, bestDay.y - 54);
  const peakCalloutSvg =
    bestDay.count > 0
      ? `
  <line x1="${bestDay.x.toFixed(1)}" y1="${(bestDay.y - 6).toFixed(1)}" x2="${bestDay.x.toFixed(1)}" y2="${(beaconY + 23).toFixed(1)}" stroke="#6EE7B7" stroke-opacity="0.8" stroke-dasharray="2 2" stroke-width="1.1"/>
  <circle cx="${bestDay.x.toFixed(1)}" cy="${(bestDay.y - 3).toFixed(1)}" r="3.2" fill="#ECFDF5"/>
  <path d="M ${(beaconX - 66).toFixed(1)} ${(beaconY + 5).toFixed(1)} L ${(beaconX - 60).toFixed(1)} ${(beaconY - 1).toFixed(1)} H ${(beaconX + 60).toFixed(1)} L ${(beaconX + 66).toFixed(1)} ${(beaconY + 5).toFixed(1)} V ${(beaconY + 17).toFixed(1)} L ${(beaconX + 60).toFixed(1)} ${(beaconY + 23).toFixed(1)} H ${(beaconX - 60).toFixed(1)} L ${(beaconX - 66).toFixed(1)} ${(beaconY + 17).toFixed(1)} Z" fill="#061D1A" fill-opacity="0.94" stroke="#10DC86" stroke-opacity="0.85" stroke-width="1.15"/>
  <text x="${beaconX.toFixed(1)}" y="${(beaconY + 14.5).toFixed(1)}" text-anchor="middle" fill="#A7F3D0" font-family="${MONO}" font-size="9.6" font-weight="800" letter-spacing="0.6">▲ PEAK · ${bestDay.count}/DAY</text>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="474" viewBox="0 0 820 474" role="img" aria-label="Orbital Holographic 3D Contribution Terrain — ${totalContributions} contributions across 52 weeks">
  <defs>
    <linearGradient id="cosmosBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#060B17"/>
      <stop offset="50%" stop-color="#0A1224"/>
      <stop offset="100%" stop-color="#04070E"/>
    </linearGradient>
    <linearGradient id="isoHudTop" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#152033"/>
      <stop offset="100%" stop-color="#0A111F"/>
    </linearGradient>
    <linearGradient id="isoHudBot" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#09101C"/>
      <stop offset="100%" stop-color="#131D2E"/>
    </linearGradient>
    <radialGradient id="nebulaViolet" cx="15%" cy="24%" r="55%">
      <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.24"/>
      <stop offset="55%" stop-color="#3B82F6" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#04070E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebulaCyan" cx="85%" cy="74%" r="58%">
      <stop offset="0%" stop-color="#10DC86" stop-opacity="0.20"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.09"/>
      <stop offset="100%" stop-color="#04070E" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="holoRim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.8"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.85"/>
    </linearGradient>
    <linearGradient id="holoRule" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.1"/>
      <stop offset="30%" stop-color="#A78BFA" stop-opacity="0.75"/>
      <stop offset="55%" stop-color="#00E5FF" stop-opacity="0.85"/>
      <stop offset="80%" stop-color="#10DC86" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.1"/>
    </linearGradient>
    <linearGradient id="underGlow" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.38"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.48"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.42"/>
    </linearGradient>
    <linearGradient id="slabLeft" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#162845"/>
      <stop offset="100%" stop-color="#0A1426"/>
    </linearGradient>
    <linearGradient id="slabRight" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0E1C31"/>
      <stop offset="100%" stop-color="#060C18"/>
    </linearGradient>
    <linearGradient id="t1L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#818CF8"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient>
    <linearGradient id="t1R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#4F46E5"/><stop offset="100%" stop-color="#151336"/></linearGradient>
    <linearGradient id="t2L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#22D3EE"/><stop offset="100%" stop-color="#0C2A4D"/></linearGradient>
    <linearGradient id="t2R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#0284C7"/><stop offset="100%" stop-color="#081D38"/></linearGradient>
    <linearGradient id="t3L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#10DC86"/><stop offset="100%" stop-color="#064E3B"/></linearGradient>
    <linearGradient id="t3R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#04382B"/></linearGradient>
    <linearGradient id="t4L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#6EE7B7"/><stop offset="45%" stop-color="#10DC86"/><stop offset="100%" stop-color="#065F46"/></linearGradient>
    <linearGradient id="t4R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#2DD4BF"/><stop offset="50%" stop-color="#059669"/><stop offset="100%" stop-color="#044736"/></linearGradient>
    <linearGradient id="beamGrad" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="#A7F3D0" stop-opacity="0.82"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#00E5FF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="lidarSweep" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.16"/>
      <stop offset="85%" stop-color="#6EE7B7" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="#6EE7B7" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="cometGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
      <stop offset="100%" stop-color="#67E8F9" stop-opacity="0.9"/>
    </linearGradient>
    <linearGradient id="spectrumBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#131C2D"/>
      <stop offset="25%" stop-color="#818CF8"/>
      <stop offset="52%" stop-color="#22D3EE"/>
      <stop offset="78%" stop-color="#10DC86"/>
      <stop offset="100%" stop-color="#A7F3D0"/>
    </linearGradient>
    <clipPath id="isoClip">
      <path d="M 28 6 L 792 6 L 812 26 L 812 448 L 792 468 L 28 468 L 8 448 L 8 26 Z"/>
    </clipPath>
  </defs>

  <!-- Unified Chamfered Orbital Command Viewport -->
  <g clip-path="url(#isoClip)">
    <rect x="8" y="6" width="804" height="462" fill="url(#cosmosBg)"/>
    <rect x="8" y="6" width="804" height="462" fill="url(#nebulaViolet)"/>
    <rect x="8" y="6" width="804" height="462" fill="url(#nebulaCyan)"/>

    <!-- Top Orbital HUD Plate -->
    <rect x="8" y="6" width="804" height="52" fill="url(#isoHudTop)"/>
    <rect x="8" y="58" width="804" height="1.5" fill="url(#holoRule)"/>

    ${starsSvg}
    ${rulerSvg}

    <!-- Subtle Shooting Comet Streak across upper cosmos -->
    <g opacity="0">
      <animate attributeName="opacity" values="0;0;0.85;0;0" keyTimes="0;0.14;0.20;0.28;1" dur="9s" repeatCount="indefinite"/>
      <line x1="120" y1="74" x2="188" y2="96" stroke="url(#cometGrad)" stroke-width="1.6" stroke-linecap="round">
        <animateTransform attributeName="transform" type="translate" values="0 0;0 0;220 68;220 68;0 0" keyTimes="0;0.14;0.28;0.99;1" dur="9s" repeatCount="indefinite"/>
      </line>
    </g>

    <!-- Animated Holographic LiDAR Scan Wave -->
    <g opacity="0.78">
      <polygon points="-140,60 -52,60 -122,420 -210,420" fill="url(#lidarSweep)">
        <animateTransform attributeName="transform" type="translate" values="0 0;1070 0" dur="9.5s" repeatCount="indefinite"/>
      </polygon>
    </g>

    <!-- Levitating Dual-Tier 3D Crystal Landscape -->
    ${plinthSvg}
    ${barsSvg}
    ${beamsSvg}
    ${monthLabelsSvg}
    ${dayLabelsSvg}
    ${peakCalloutSvg}

    <!-- Bottom Orbital Telemetry Deck -->
    <rect x="8" y="420" width="804" height="48" fill="url(#isoHudBot)"/>
    <rect x="8" y="420" width="804" height="1.2" fill="url(#holoRule)" opacity="0.55"/>
  </g>

  <!-- Outer Chamfered Neon Frame + Corner Tactical Reticles -->
  <path d="M 28 6.7 L 792 6.7 L 811.3 26 L 811.3 448 L 792 467.3 L 28 467.3 L 8.7 448 L 8.7 26 Z" fill="none" stroke="url(#holoRim)" stroke-opacity="0.55" stroke-width="1.35"/>
  <path d="M 16 42 V 29 L 30 15 H 52 M 804 42 V 29 L 790 15 H 768 M 16 432 V 445 L 30 459 H 52 M 804 432 V 445 L 790 459 H 768" fill="none" stroke="#A78BFA" stroke-opacity="0.6" stroke-width="1.6" stroke-linecap="round"/>

  <!-- Top Orbital HUD Content -->
  <g transform="translate(34, 24)">
    <circle cx="8" cy="8" r="7.5" fill="none" stroke="#00E5FF" stroke-opacity="0.55" stroke-width="1" stroke-dasharray="4 3">
      <animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="12s" repeatCount="indefinite"/>
    </circle>
    <circle cx="8" cy="8" r="2.8" fill="#00E5FF"/>
    <text x="24" y="12.5" fill="#F0F6FC" font-family="${FONT}" font-size="14.5" font-weight="700" letter-spacing="0.2">Orbital 3D Contribution Terrain</text>
    <text x="262" y="12" fill="#5D728F" font-family="${MONO}" font-size="9.6" font-weight="700" letter-spacing="1">// ISO-30° · 52W</text>
  </g>

  <!-- Right Frosted Micro Telemetry Chips -->
  <rect x="466" y="21" width="106" height="22" rx="11" fill="#10DC86" fill-opacity="0.12" stroke="#10DC86" stroke-opacity="0.4" stroke-width="1"/>
  <text x="519" y="35.2" text-anchor="middle" fill="#6EE7B7" font-family="${MONO}" font-size="9.5" font-weight="700">${totalContributions} TOTAL</text>

  <rect x="580" y="21" width="102" height="22" rx="11" fill="#00E5FF" fill-opacity="0.11" stroke="#00E5FF" stroke-opacity="0.38" stroke-width="1"/>
  <text x="631" y="35.2" text-anchor="middle" fill="#67E8F9" font-family="${MONO}" font-size="9.5" font-weight="700">${activeDays} ACTIVE</text>

  <rect x="690" y="21" width="98" height="22" rx="11" fill="#A78BFA" fill-opacity="0.12" stroke="#A78BFA" stroke-opacity="0.4" stroke-width="1"/>
  <text x="739" y="35.2" text-anchor="middle" fill="#DDD6FE" font-family="${MONO}" font-size="9.5" font-weight="700">${longestStreak}D STREAK</text>

  <!-- Bottom Orbital Telemetry Content -->
  <text x="32" y="448" fill="#6E829B" font-family="${MONO}" font-size="9.8" font-weight="700" letter-spacing="0.8">SPECTRUM</text>
  <rect x="104" y="440" width="136" height="8" rx="4" fill="url(#spectrumBar)" stroke="#23334B" stroke-width="0.8"/>
  <text x="249" y="448" fill="#6EE7B7" font-family="${MONO}" font-size="9.5" font-weight="700">PEAK</text>

  <circle cx="332" cy="444.5" r="3.2" fill="#00E5FF">
    <animate attributeName="opacity" values="1;0.25;1" dur="1.8s" repeatCount="indefinite"/>
  </circle>
  <text x="342" y="448" fill="#9FB0C3" font-family="${MONO}" font-size="9.8" font-weight="700" letter-spacing="0.6">LIDAR SWEEP ACTIVE</text>

  <text x="788" y="448" text-anchor="end" fill="#8EA2BA" font-family="${MONO}" font-size="9.8" font-weight="700" letter-spacing="0.6">PEAK MONTH: ${esc(peakMonth.label.toUpperCase())} (${peakMonth.count})</text>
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

  // 3. Write Bespoke Galaga Cyber-Arcade Contribution Battle SVG
  const arcadeSvg = makeCyberArcadeGame({
    days: contribData?.days || [],
    totalContributions,
    activeDays: analyzed.activeDays,
    longestStreak: analyzed.longestStreak,
  });
  fs.writeFileSync(path.join(OUT_DIR, "contribution-arcade.svg"), arcadeSvg, "utf8");

  // 4. Write Bespoke Orbital Holographic 3D Contribution Landscape SVG
  const contrib3dSvg = makeContribution3DLandscape({
    days: contribData?.days || [],
    totalContributions,
    activeDays: analyzed.activeDays,
    longestStreak: analyzed.longestStreak,
    peakMonth: analyzed.peakMonth,
  });
  fs.writeFileSync(path.join(OUT_DIR, "contribution-3d.svg"), contrib3dSvg, "utf8");

  console.log(
    `Updated stats, analytics, arcade HUD & 3D landscape SVGs: contribs=${totalContributions}, repos=${publicRepos}, stars=${totalStars}, streak=${analyzed.longestStreak}d, activeDays=${analyzed.activeDays}, peakDay=${analyzed.peakWeekday}, peakMonth=${analyzed.peakMonth.label}(${analyzed.peakMonth.count})`
  );
}

main();
