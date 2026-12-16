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

  // Grid geometry inside 820x336 arcade viewport
  const cellW = 10.6;
  const cellH = 10.6;
  const pitchX = 13.75;
  const pitchY = 14.5;
  const gridW = (numWeeks - 1) * pitchX + cellW;
  const startX = Math.round((820 - gridW) / 2);
  const startY = 98;

  function blockStyle(count) {
    if (count <= 0) return { fill: "#101724", stroke: "#1B2638", glow: false };
    if (count <= 2) return { fill: "#818CF8", stroke: "#A5B4FC", glow: false };
    if (count <= 5) return { fill: "#22D3EE", stroke: "#67E8F9", glow: false };
    if (count <= 12) return { fill: "#10DC86", stroke: "#6EE7B7", glow: true };
    return { fill: "#6EE7B7", stroke: "#ECFDF5", glow: true };
  }

  // Pick 6 real active target columns distributed across the 52-week battlefield
  const colPeaks = [];
  for (let w = 0; w < numWeeks; w++) {
    let best = null;
    for (let d = 0; d < 7; d++) {
      const c = grid[w][d];
      if (c && c.count > 0 && (!best || c.count > best.count)) {
        best = { w, d, count: c.count, cx: startX + w * pitchX + cellW / 2, cy: startY + d * pitchY + cellH / 2 };
      }
    }
    if (best) colPeaks.push(best);
  }

  // Partition timeline into 6 zones and pick the strongest real target in each zone
  const targets = [];
  for (let z = 0; z < 6; z++) {
    const lo = Math.floor((z * numWeeks) / 6);
    const hi = Math.floor(((z + 1) * numWeeks) / 6);
    const zoneBest = colPeaks
      .filter((p) => p.w >= lo && p.w < hi)
      .sort((a, b) => b.count - a.count)[0];
    if (zoneBest) targets.push(zoneBest);
  }
  if (targets.length === 0) {
    targets.push({ w: 26, d: 3, count: 10, cx: 410, cy: startY + 3 * pitchY + cellH / 2 });
  }
  const targetSet = new Set(targets.map((t) => `${t.w}-${t.d}`));

  // Scrolling 2-layer parallax starfield
  let starsSvg = "";
  for (let i = 0; i < 36; i++) {
    const sx = 24 + ((i * 211 + 37) % 772);
    const sy0 = 56 + ((i * 79) % 210);
    const r = (i % 5 === 0 ? 1.35 : i % 3 === 0 ? 0.95 : 0.6).toFixed(2);
    const col = i % 7 === 0 ? "#67E8F9" : i % 11 === 0 ? "#F472B6" : "#E2E8F0";
    const dur = (i % 2 === 0 ? 7 + (i % 5) * 1.4 : 11 + (i % 4) * 1.6).toFixed(1);
    const op = i % 3 === 0 ? "0.65" : "0.35";
    starsSvg += `<circle cx="${sx}" cy="${sy0}" r="${r}" fill="${col}" opacity="${op}"><animate attributeName="cy" values="54;286" dur="${dur}s" begin="-${((i * 1.3) % Number(dur)).toFixed(1)}s" repeatCount="indefinite"/></circle>`;
  }

  // Render real 52x7 neon contribution blocks
  let gridSvg = "";
  for (let w = 0; w < numWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const cell = grid[w][d];
      const count = cell ? cell.count : 0;
      const x = startX + w * pitchX;
      const y = startY + d * pitchY;
      const st = blockStyle(count);
      const isTargeted = targetSet.has(`${w}-${d}`);
      if (st.glow) {
        gridSvg += `<rect x="${(x - 1).toFixed(1)}" y="${(y - 1).toFixed(1)}" width="${(cellW + 2).toFixed(1)}" height="${(cellH + 2).toFixed(1)}" rx="3.4" fill="${st.fill}" fill-opacity="0.22"/>`;
      }
      gridSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cellW}" height="${cellH}" rx="2.6" fill="${st.fill}" stroke="${st.stroke}" stroke-opacity="${count > 0 ? (isTargeted ? "0.95" : "0.45") : "0.55"}" stroke-width="${isTargeted ? "0.95" : "0.65"}"/>`;
      if (count >= 13) {
        gridSvg += `<rect x="${(x + 2.8).toFixed(1)}" y="${(y + 2.8).toFixed(1)}" width="5" height="5" rx="1.2" fill="#ECFDF5" fill-opacity="0.7"/>`;
      }
    }
  }

  // Choreograph 18s Starfighter strafe + twin plasma laser fire + shockwave impact + floating score popups
  const totalDur = 18;
  const n = targets.length;
  const shipXValues = [];
  const shipKeyTimes = [];
  let fxSvg = "";

  for (let i = 0; i < n; i++) {
    const t = targets[i];
    const segStart = i / n;
    const arrive = segStart + 0.35 / n;
    const depart = segStart + 0.88 / n;
    if (i === 0) {
      shipXValues.push(t.cx.toFixed(1));
      shipKeyTimes.push("0");
    } else {
      shipXValues.push(t.cx.toFixed(1));
      shipKeyTimes.push(arrive.toFixed(4));
    }
    shipXValues.push(t.cx.toFixed(1));
    shipKeyTimes.push(depart.toFixed(4));

    // Synchronized double-tap twin laser salvo + impact shockwave + floating score popup
    const fireStart = i === 0 ? 0.02 / n : arrive + 0.02 / n;
    const hitTime = fireStart + 0.16 / n;
    const fire2Start = hitTime + 0.05 / n;
    const hit2Time = fire2Start + 0.15 / n;
    const burstEnd = Math.min(0.995, hit2Time + 0.28 / n);
    const ktLaser1 = `0;${Math.max(0.001, fireStart - 0.003).toFixed(4)};${fireStart.toFixed(4)};${hitTime.toFixed(4)};${Math.min(0.998, hitTime + 0.005).toFixed(4)};1`;
    const ktLaser2 = `0;${Math.max(0.001, fire2Start - 0.003).toFixed(4)};${fire2Start.toFixed(4)};${hit2Time.toFixed(4)};${Math.min(0.998, hit2Time + 0.005).toFixed(4)};1`;
    const ktBurst = `0;${Math.max(0.001, hitTime - 0.003).toFixed(4)};${hitTime.toFixed(4)};${burstEnd.toFixed(4)};${Math.min(0.999, burstEnd + 0.004).toFixed(4)};1`;

    const lx1 = (t.cx - 8).toFixed(1);
    const lx2 = (t.cx + 8).toFixed(1);
    const hitY = (t.cy + 4).toFixed(1);

    fxSvg += `
    <!-- Target ${i + 1}: Twin Plasma Laser Salvo (Shot 1 & Shot 2) -->
    <g opacity="0">
      <animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="${ktLaser1}" dur="${totalDur}s" repeatCount="indefinite"/>
      <rect x="${lx1}" y="226" width="2.8" height="20" rx="1.4" fill="url(#laserGrad)">
        <animate attributeName="y" values="226;226;226;${hitY};${hitY};226" keyTimes="${ktLaser1}" dur="${totalDur}s" repeatCount="indefinite"/>
      </rect>
      <rect x="${lx2}" y="226" width="2.8" height="20" rx="1.4" fill="url(#laserGrad)">
        <animate attributeName="y" values="226;226;226;${hitY};${hitY};226" keyTimes="${ktLaser1}" dur="${totalDur}s" repeatCount="indefinite"/>
      </rect>
    </g>
    <g opacity="0">
      <animate attributeName="opacity" values="0;0;1;1;0;0" keyTimes="${ktLaser2}" dur="${totalDur}s" repeatCount="indefinite"/>
      <rect x="${lx1}" y="226" width="2.8" height="20" rx="1.4" fill="url(#laserGrad)">
        <animate attributeName="y" values="226;226;226;${hitY};${hitY};226" keyTimes="${ktLaser2}" dur="${totalDur}s" repeatCount="indefinite"/>
      </rect>
      <rect x="${lx2}" y="226" width="2.8" height="20" rx="1.4" fill="url(#laserGrad)">
        <animate attributeName="y" values="226;226;226;${hitY};${hitY};226" keyTimes="${ktLaser2}" dur="${totalDur}s" repeatCount="indefinite"/>
      </rect>
    </g>

    <!-- Target ${i + 1}: Neon Shockwave Ring + Floating Score Popup (+${t.count}) -->
    <g opacity="0">
      <animate attributeName="opacity" values="0;0;1;0;0;0" keyTimes="${ktBurst}" dur="${totalDur}s" repeatCount="indefinite"/>
      <circle cx="${t.cx.toFixed(1)}" cy="${t.cy.toFixed(1)}" r="4" fill="none" stroke="#6EE7B7" stroke-width="2">
        <animate attributeName="r" values="4;4;6;22;22;4" keyTimes="${ktBurst}" dur="${totalDur}s" repeatCount="indefinite"/>
      </circle>
      <circle cx="${t.cx.toFixed(1)}" cy="${t.cy.toFixed(1)}" r="3" fill="#00E5FF" fill-opacity="0.7">
        <animate attributeName="r" values="3;3;4;13;13;3" keyTimes="${ktBurst}" dur="${totalDur}s" repeatCount="indefinite"/>
      </circle>
      <text x="${t.cx.toFixed(1)}" y="${(t.cy - 8).toFixed(1)}" text-anchor="middle" fill="#FDE047" font-family="${MONO}" font-size="11.5" font-weight="800">
        +${t.count}
        <animate attributeName="y" values="${(t.cy - 6).toFixed(1)};${(t.cy - 6).toFixed(1)};${(t.cy - 8).toFixed(1)};${(t.cy - 28).toFixed(1)};${(t.cy - 28).toFixed(1)};${(t.cy - 6).toFixed(1)}" keyTimes="${ktBurst}" dur="${totalDur}s" repeatCount="indefinite"/>
      </text>
    </g>`;
  }
  // Close loop seamlessly back to Target 0
  shipXValues.push(targets[0].cx.toFixed(1));
  shipKeyTimes.push("1");

  const splineCount = shipKeyTimes.length - 1;
  const shipSplines = Array(splineCount).fill("0.42 0 0.58 1").join(";");
  const shipTranslateValues = shipXValues.map((x) => `${x} 248`).join(";");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="336" viewBox="0 0 820 336" role="img" aria-label="Galaga Cyber-Arcade Contribution Battle — Score ${totalContributions}">
  <defs>
    <linearGradient id="cabBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070B15"/>
      <stop offset="50%" stop-color="#0B1120"/>
      <stop offset="100%" stop-color="#04070E"/>
    </linearGradient>
    <linearGradient id="hudTopBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#172030"/>
      <stop offset="100%" stop-color="#0B111C"/>
    </linearGradient>
    <linearGradient id="hudBotBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#0A101A"/>
      <stop offset="100%" stop-color="#141C2B"/>
    </linearGradient>
    <radialGradient id="arcadePink" cx="14%" cy="32%" r="48%">
      <stop offset="0%" stop-color="#EC4899" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#04070E" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="arcadeCyan" cx="86%" cy="74%" r="52%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#04070E" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="cabRim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.55"/>
      <stop offset="50%" stop-color="#A78BFA" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.55"/>
    </linearGradient>
    <linearGradient id="neonDivider" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.1"/>
      <stop offset="28%" stop-color="#00E5FF" stop-opacity="0.75"/>
      <stop offset="52%" stop-color="#EC4899" stop-opacity="0.7"/>
      <stop offset="76%" stop-color="#10DC86" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.1"/>
    </linearGradient>
    <linearGradient id="laserGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="45%" stop-color="#00E5FF"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.1"/>
    </linearGradient>
    <linearGradient id="railGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0"/>
      <stop offset="20%" stop-color="#00E5FF" stop-opacity="0.35"/>
      <stop offset="50%" stop-color="#10DC86" stop-opacity="0.55"/>
      <stop offset="80%" stop-color="#A78BFA" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </linearGradient>
    <pattern id="crtLines" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="1" fill="#FFFFFF" fill-opacity="0.032"/>
    </pattern>
    <clipPath id="cabClip"><rect x="8" y="6" width="804" height="324" rx="20"/></clipPath>
    <clipPath id="arenaClip"><rect x="8" y="54" width="804" height="234"/></clipPath>
  </defs>

  <!-- Unified Illuminated Dark-Glass Arcade Cabinet -->
  <g clip-path="url(#cabClip)">
    <rect x="8" y="6" width="804" height="324" fill="url(#cabBg)"/>
    <rect x="8" y="6" width="804" height="324" fill="url(#arcadePink)"/>
    <rect x="8" y="6" width="804" height="324" fill="url(#arcadeCyan)"/>

    <!-- Top Integrated HUD Bar -->
    <rect x="8" y="6" width="804" height="48" fill="url(#hudTopBg)"/>
    <rect x="8" y="53" width="804" height="1.5" fill="url(#neonDivider)"/>

    <!-- Playfield Starfield + Subtle CRT Scanlines -->
    <g clip-path="url(#arenaClip)">
      ${starsSvg}
      <rect x="8" y="54" width="804" height="234" fill="url(#crtLines)"/>

      <!-- Cruising Upper-Lane Neon Magenta Boss UFO Drone -->
      <g>
        <animateTransform attributeName="transform" type="translate" values="100 68;710 68;100 68" keyTimes="0;0.5;1" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1" dur="14s" repeatCount="indefinite"/>
        <ellipse cx="0" cy="4" rx="22" ry="5.5" fill="#EC4899" fill-opacity="0.16"/>
        <path d="M -13 2 Q 0 -9 13 2 Z" fill="#A78BFA" fill-opacity="0.7" stroke="#E9D5FF" stroke-width="0.9"/>
        <ellipse cx="0" cy="3" rx="17" ry="4.5" fill="#1E1B4B" stroke="#EC4899" stroke-width="1.2"/>
        <circle cx="-8" cy="3" r="1.7" fill="#00E5FF"><animate attributeName="opacity" values="1;0.2;1" dur="0.7s" repeatCount="indefinite"/></circle>
        <circle cx="0" cy="3.5" r="1.7" fill="#FDE047"><animate attributeName="opacity" values="0.2;1;0.2" dur="0.7s" repeatCount="indefinite"/></circle>
        <circle cx="8" cy="3" r="1.7" fill="#10DC86"><animate attributeName="opacity" values="1;0.2;1" dur="0.7s" repeatCount="indefinite"/></circle>
      </g>

      <!-- Real 52x7 Neon Contribution Matrix -->
      ${gridSvg}

      <!-- Synchronized Laser Shots, Impact Shockwaves & Floating Score Popups -->
      ${fxSvg}

      <!-- Bottom Neon Plasma Flight Rail -->
      <rect x="44" y="269" width="732" height="1.6" fill="url(#railGrad)"/>

      <!-- Custom Sleek Glowing Cyber-Starfighter -->
      <g>
        <animateTransform attributeName="transform" type="translate" values="${shipTranslateValues}" keyTimes="${shipKeyTimes.join(";")}" calcMode="spline" keySplines="${shipSplines}" dur="${totalDur}s" repeatCount="indefinite"/>
        <!-- Ambient Ship Plasma Aura -->
        <ellipse cx="0" cy="4" rx="24" ry="12" fill="#00E5FF" fill-opacity="0.12"/>
        <!-- Twin Flickering Plasma Thrusters -->
        <polygon points="-8,11 -4,11 -6,21" fill="#00E5FF" opacity="0.85">
          <animate attributeName="points" values="-8,11 -4,11 -6,21;-8,11 -4,11 -6,16;-8,11 -4,11 -6,22;-8,11 -4,11 -6,21" dur="0.28s" repeatCount="indefinite"/>
        </polygon>
        <polygon points="4,11 8,11 6,21" fill="#10DC86" opacity="0.85">
          <animate attributeName="points" values="4,11 8,11 6,21;4,11 8,11 6,16;4,11 8,11 6,22;4,11 8,11 6,21" dur="0.28s" repeatCount="indefinite"/>
        </polygon>
        <!-- Wing Laser Cannons -->
        <rect x="-11.5" y="-12" width="2.4" height="11" rx="1" fill="#00E5FF"/>
        <rect x="9.1" y="-12" width="2.4" height="11" rx="1" fill="#00E5FF"/>
        <!-- Swept Starfighter Wings -->
        <polygon points="0,-16 -17,8 -10,11 -4,6 4,6 10,11 17,8" fill="#1E293B" stroke="#60D5FF" stroke-width="1.2" stroke-linejoin="round"/>
        <!-- Central Hull & Glowing Cockpit -->
        <polygon points="0,-18 -5,8 0,11 5,8" fill="#E2E8F0"/>
        <polygon points="0,-10 -2.6,1 0,4 2.6,1" fill="#EC4899"/>
      </g>
    </g>

    <!-- Bottom Integrated Control Deck -->
    <rect x="8" y="288" width="804" height="42" fill="url(#hudBotBg)"/>
    <rect x="8" y="288" width="804" height="1.2" fill="url(#neonDivider)" opacity="0.6"/>
  </g>

  <!-- Crisp Outer Neon Cabinet Border -->
  <rect x="8.7" y="6.7" width="802.6" height="322.6" rx="19.3" fill="none" stroke="url(#cabRim)" stroke-width="1.25"/>

  <!-- Top HUD Content -->
  <circle cx="30" cy="30" r="4" fill="#FF5F56"/>
  <circle cx="44" cy="30" r="4" fill="#FFBD2E"/>
  <circle cx="58" cy="30" r="4" fill="#10DC86"/>
  <text x="78" y="34" fill="#00E5FF" font-family="${MONO}" font-size="11.5" font-weight="700" letter-spacing="1">1UP · ROTNODAS</text>

  <text x="326" y="34" text-anchor="middle" fill="#7D8590" font-family="${MONO}" font-size="10.2" font-weight="700" letter-spacing="0.8">HIGH SCORE</text>
  <text x="398" y="34" text-anchor="middle" fill="#FDE047" font-family="${MONO}" font-size="13" font-weight="800" letter-spacing="1.5">${score}</text>
  <text x="518" y="34" text-anchor="middle" fill="#9FB0C3" font-family="${MONO}" font-size="10.2" font-weight="600" letter-spacing="0.8">STREAK ${longestStreak}D · ${activeDays} ACTIVE</text>

  <!-- Right 3 Mini Neon Ship Lives + Stage Tag -->
  <g transform="translate(684, 24)">
    <polygon points="6,0 0,10 6,8 12,10" fill="#00E5FF"/>
    <polygon points="22,0 16,10 22,8 28,10" fill="#10DC86"/>
    <polygon points="38,0 32,10 38,8 44,10" fill="#A78BFA"/>
  </g>
  <text x="794" y="34" text-anchor="end" fill="#8EA2BA" font-family="${MONO}" font-size="10.2" font-weight="700" letter-spacing="0.8">STAGE 52W</text>

  <!-- Bottom Control Deck Content -->
  <text x="28" y="313" fill="#7D8590" font-family="${MONO}" font-size="10" font-weight="700" letter-spacing="0.7">ENERGY</text>
  <rect x="86" y="304.5" width="11" height="11" rx="2.6" fill="#101724" stroke="#263449" stroke-width="0.8"/>
  <rect x="102" y="304.5" width="11" height="11" rx="2.6" fill="#818CF8"/>
  <rect x="118" y="304.5" width="11" height="11" rx="2.6" fill="#22D3EE"/>
  <rect x="134" y="304.5" width="11" height="11" rx="2.6" fill="#10DC86"/>
  <rect x="150" y="304.5" width="11" height="11" rx="2.6" fill="#6EE7B7"/>
  <text x="170" y="313" fill="#7D8590" font-family="${MONO}" font-size="9.8" font-weight="700">MAX</text>

  <text x="410" y="313" text-anchor="middle" fill="#9FB0C3" font-family="${MONO}" font-size="10.2" font-weight="600" letter-spacing="0.9">CYBER-GALAGA MK-V  ·  365-DAY BATTLEFIELD</text>

  <circle cx="668" cy="309.5" r="3.2" fill="#10DC86">
    <animate attributeName="opacity" values="1;0.25;1" dur="1.8s" repeatCount="indefinite"/>
  </circle>
  <text x="794" y="313" text-anchor="end" fill="#8EA2BA" font-family="${MONO}" font-size="10" font-weight="600" letter-spacing="0.6">AUTO-SYNC · DAILY</text>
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

  // Dramatic steeper-angle isometric projection for immersive floating crystal skyline
  const wx = 11.4;
  const wy = 3.25;
  const dx = -12.8;
  const dy = 5.45;

  const minRelX = 6 * dx;
  const maxRelX = (numWeeks - 1) * wx;
  const spanX = maxRelX - minRelX;
  const originX = 410 - spanX / 2 - minRelX;
  const originY = 148;

  const project = (w, d) => ({
    x: originX + w * wx + d * dx,
    y: originY + w * wy + d * dy,
  });

  // Deterministic deep-space starfield (42 stars with gentle staggered twinkle)
  let starsSvg = "";
  for (let i = 0; i < 42; i++) {
    const sx = 26 + ((i * 197 + 43) % 768);
    const sy = 56 + ((i * 113 + 29) % 306);
    const r = (i % 5 === 0 ? 1.25 : i % 3 === 0 ? 0.9 : 0.6).toFixed(2);
    const col = i % 7 === 0 ? "#67E8F9" : i % 11 === 0 ? "#C4B5FD" : "#E2E8F0";
    const dur = (2.8 + (i % 6) * 0.7).toFixed(1);
    const begin = ((i % 9) * 0.4).toFixed(1);
    const baseOp = i % 4 === 0 ? "0.65" : "0.35";
    starsSvg += `<circle cx="${sx}" cy="${sy}" r="${r}" fill="${col}" opacity="${baseOp}"><animate attributeName="opacity" values="${baseOp};0.1;${baseOp}" dur="${dur}s" begin="${begin}s" repeatCount="indefinite"/></circle>`;
  }

  // Subtle perspective holographic floor grid beneath the floating island
  const p0 = project(-1.0, -1.0);
  const p1 = project(numWeeks, -1.0);
  const p2 = project(numWeeks, 7.0);
  const p3 = project(-1.0, 7.0);
  const shadowOffsetY = 26;
  const plinthDepth = 13;

  // Holographic deck grid lines on the plinth surface
  let deckGridSvg = "";
  for (let w = 0; w <= numWeeks; w += 4) {
    const a = project(w - 0.5, -0.5);
    const b = project(w - 0.5, 6.5);
    deckGridSvg += `<line x1="${a.x.toFixed(1)}" y1="${(a.y + 4).toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${(b.y + 4).toFixed(1)}" stroke="#00E5FF" stroke-opacity="0.09" stroke-width="0.7"/>`;
  }
  for (let d = 0; d <= 7; d++) {
    const a = project(-0.5, d - 0.5);
    const b = project(numWeeks - 0.5, d - 0.5);
    deckGridSvg += `<line x1="${a.x.toFixed(1)}" y1="${(a.y + 4).toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${(b.y + 4).toFixed(1)}" stroke="#A78BFA" stroke-opacity="0.09" stroke-width="0.7"/>`;
  }

  const plinthSvg = `
  <!-- Floating Neon Under-Glow Shadow -->
  <polygon points="${p0.x.toFixed(1)},${(p0.y + shadowOffsetY).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + shadowOffsetY).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + shadowOffsetY).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + shadowOffsetY).toFixed(1)}" fill="url(#underGlow)" opacity="0.55"/>

  <!-- Translucent Floating Glass Slab -->
  <polygon points="${p3.x.toFixed(1)},${(p3.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4 + plinthDepth).toFixed(1)}" fill="url(#slabLeft)" stroke="#1E3552" stroke-width="0.9"/>
  <polygon points="${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4 + plinthDepth).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4 + plinthDepth).toFixed(1)}" fill="url(#slabRight)" stroke="#172A42" stroke-width="0.9"/>
  <polygon points="${p0.x.toFixed(1)},${(p0.y + 4).toFixed(1)} ${p1.x.toFixed(1)},${(p1.y + 4).toFixed(1)} ${p2.x.toFixed(1)},${(p2.y + 4).toFixed(1)} ${p3.x.toFixed(1)},${(p3.y + 4).toFixed(1)}" fill="#0A1220" fill-opacity="0.92" stroke="url(#holoRim)" stroke-width="1.35"/>
  ${deckGridSvg}`;

  function tierIds(count) {
    if (count <= 0) return { tier: 0, top: "#141D2E", left: "#0E1522", right: "#0A0F1A", stroke: "#1F2D42", spine: null };
    if (count <= 2) return { tier: 1, top: "#818CF8", left: "url(#t1L)", right: "url(#t1R)", stroke: "#C7D2FE", spine: "#A5B4FC" };
    if (count <= 5) return { tier: 2, top: "#22D3EE", left: "url(#t2L)", right: "url(#t2R)", stroke: "#A5F3FC", spine: "#67E8F9" };
    if (count <= 12) return { tier: 3, top: "#10DC86", left: "url(#t3L)", right: "url(#t3R)", stroke: "#A7F3D0", spine: "#6EE7B7" };
    return { tier: 4, top: "#A7F3D0", left: "url(#t4L)", right: "url(#t4R)", stroke: "#ECFDF5", spine: "#FFFFFF" };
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
      const h = count <= 0 ? 3 : Math.min(82, 12 + Math.pow(count, 0.64) * 12.5);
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

      const topStroke = count > 0 ? ` stroke="${pal.stroke}" stroke-opacity="0.72" stroke-width="0.65"` : ` stroke="${pal.stroke}" stroke-opacity="0.4" stroke-width="0.45"`;

      barsSvg += `<polygon points="${b3x.toFixed(1)},${b3y.toFixed(1)} ${b2x.toFixed(1)},${b2y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)} ${b3x.toFixed(1)},${t3y.toFixed(1)}" fill="${pal.left}"/>`;
      barsSvg += `<polygon points="${b2x.toFixed(1)},${b2y.toFixed(1)} ${b1x.toFixed(1)},${b1y.toFixed(1)} ${b1x.toFixed(1)},${t1y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)}" fill="${pal.right}"/>`;
      barsSvg += `<polygon points="${b0x.toFixed(1)},${t0y.toFixed(1)} ${b1x.toFixed(1)},${t1y.toFixed(1)} ${b2x.toFixed(1)},${t2y.toFixed(1)} ${b3x.toFixed(1)},${t3y.toFixed(1)}" fill="${pal.top}"${topStroke}/>`;

      // Luminous vertical crystal edge spine on taller towers
      if (count >= 4 && pal.spine) {
        barsSvg += `<line x1="${b2x.toFixed(1)}" y1="${t2y.toFixed(1)}" x2="${b2x.toFixed(1)}" y2="${b2y.toFixed(1)}" stroke="${pal.spine}" stroke-opacity="0.48" stroke-width="0.75"/>`;
      }
    }
  }

  // Rising soft holographic plasma light beams on the top 4 peak spires
  const topPeaks = [...allActive].sort((a, b) => b.count - a.count).slice(0, 4);
  let beamsSvg = "";
  topPeaks.forEach((pk, idx) => {
    const beamH = idx === 0 ? 54 : 36;
    const beamW = idx === 0 ? 6 : 4;
    const dur = (2.4 + idx * 0.5).toFixed(1);
    beamsSvg += `
    <rect x="${(pk.x - beamW / 2).toFixed(1)}" y="${(pk.y - beamH).toFixed(1)}" width="${beamW}" height="${beamH}" fill="url(#beamGrad)" opacity="0.55">
      <animate attributeName="opacity" values="0.65;0.22;0.65" dur="${dur}s" repeatCount="indefinite"/>
    </rect>
    <circle cx="${pk.x.toFixed(1)}" cy="${(pk.y - 1).toFixed(1)}" r="${idx === 0 ? 4.5 : 2.8}" fill="#A7F3D0" fill-opacity="0.35"/>`;
  });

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
      monthLabelsSvg += `<text x="${pt.x.toFixed(1)}" y="${pt.y.toFixed(1)}" text-anchor="middle" fill="#6E829B" font-family="${MONO}" font-size="9.2" font-weight="600">${monthNames[m]}</text>`;
    }
  }

  // Primary peak floating holographic callout
  const bestDay = topPeaks[0] || { count: 0, x: 410, y: 120 };
  const beaconX = Math.min(Math.max(bestDay.x, 108), 710);
  const beaconY = Math.max(66, bestDay.y - 44);
  const peakCalloutSvg =
    bestDay.count > 0
      ? `
  <line x1="${bestDay.x.toFixed(1)}" y1="${(bestDay.y - 4).toFixed(1)}" x2="${bestDay.x.toFixed(1)}" y2="${(beaconY + 20).toFixed(1)}" stroke="#6EE7B7" stroke-opacity="0.75" stroke-dasharray="2 2" stroke-width="1"/>
  <circle cx="${bestDay.x.toFixed(1)}" cy="${(bestDay.y - 2).toFixed(1)}" r="2.8" fill="#ECFDF5"/>
  <rect x="${(beaconX - 58).toFixed(1)}" y="${(beaconY - 2).toFixed(1)}" width="116" height="22" rx="11" fill="#071C19" fill-opacity="0.92" stroke="#10DC86" stroke-opacity="0.8" stroke-width="1.1"/>
  <text x="${beaconX.toFixed(1)}" y="${(beaconY + 12.2).toFixed(1)}" text-anchor="middle" fill="#A7F3D0" font-family="${MONO}" font-size="9.6" font-weight="700" letter-spacing="0.5">▲ PEAK · ${bestDay.count}/DAY</text>`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="820" height="432" viewBox="0 0 820 432" role="img" aria-label="Holographic 3D Contribution Terrain — ${totalContributions} contributions across 52 weeks">
  <defs>
    <linearGradient id="cosmosBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070D1A"/>
      <stop offset="50%" stop-color="#0B1325"/>
      <stop offset="100%" stop-color="#050811"/>
    </linearGradient>
    <radialGradient id="nebulaViolet" cx="16%" cy="22%" r="55%">
      <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.22"/>
      <stop offset="55%" stop-color="#3B82F6" stop-opacity="0.07"/>
      <stop offset="100%" stop-color="#050811" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="nebulaCyan" cx="84%" cy="76%" r="58%">
      <stop offset="0%" stop-color="#10DC86" stop-opacity="0.18"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#050811" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="holoRim" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#A78BFA" stop-opacity="0.75"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.8"/>
    </linearGradient>
    <linearGradient id="underGlow" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.35"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#10DC86" stop-opacity="0.38"/>
    </linearGradient>
    <linearGradient id="slabLeft" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#13223A"/>
      <stop offset="100%" stop-color="#0A1324"/>
    </linearGradient>
    <linearGradient id="slabRight" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0D192B"/>
      <stop offset="100%" stop-color="#060C18"/>
    </linearGradient>
    <!-- Crystal Tower Vertical Gradients (deep glowing base to luminous peak) -->
    <linearGradient id="t1L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#6366F1"/><stop offset="100%" stop-color="#1E1B4B"/></linearGradient>
    <linearGradient id="t1R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#4F46E5"/><stop offset="100%" stop-color="#17153B"/></linearGradient>
    <linearGradient id="t2L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#06B6D4"/><stop offset="100%" stop-color="#0C2A4D"/></linearGradient>
    <linearGradient id="t2R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#0284C7"/><stop offset="100%" stop-color="#081D38"/></linearGradient>
    <linearGradient id="t3L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#10DC86"/><stop offset="100%" stop-color="#064E3B"/></linearGradient>
    <linearGradient id="t3R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#04392C"/></linearGradient>
    <linearGradient id="t4L" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#5EEAD4"/><stop offset="45%" stop-color="#10DC86"/><stop offset="100%" stop-color="#065F46"/></linearGradient>
    <linearGradient id="t4R" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#2DD4BF"/><stop offset="50%" stop-color="#059669"/><stop offset="100%" stop-color="#044736"/></linearGradient>
    <linearGradient id="beamGrad" x1="0%" y1="100%" x2="0%" y2="0%">
      <stop offset="0%" stop-color="#5EEAD4" stop-opacity="0.75"/>
      <stop offset="55%" stop-color="#00E5FF" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#00E5FF" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="lidarSweep" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0"/>
      <stop offset="50%" stop-color="#00E5FF" stop-opacity="0.16"/>
      <stop offset="85%" stop-color="#6EE7B7" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#6EE7B7" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="spectrumBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#182130"/>
      <stop offset="25%" stop-color="#6366F1"/>
      <stop offset="52%" stop-color="#22D3EE"/>
      <stop offset="78%" stop-color="#10DC86"/>
      <stop offset="100%" stop-color="#A7F3D0"/>
    </linearGradient>
    <clipPath id="isoClip"><rect x="8" y="6" width="804" height="420" rx="20"/></clipPath>
  </defs>

  <!-- Deep Space Backdrop + Twinkling Stars -->
  <g clip-path="url(#isoClip)">
    <rect x="8" y="6" width="804" height="420" fill="url(#cosmosBg)"/>
    <rect x="8" y="6" width="804" height="420" fill="url(#nebulaViolet)"/>
    <rect x="8" y="6" width="804" height="420" fill="url(#nebulaCyan)"/>
    ${starsSvg}

    <!-- Subtle Animated Holographic LiDAR Scan Wave -->
    <g opacity="0.75">
      <polygon points="-140,56 -55,56 -115,380 -200,380" fill="url(#lidarSweep)">
        <animateTransform attributeName="transform" type="translate" values="0 0;1060 0" dur="9.5s" repeatCount="indefinite"/>
      </polygon>
    </g>
  </g>

  <!-- Outer Glowing Glass Border + Sci-Fi HUD Corner Reticles -->
  <rect x="8.7" y="6.7" width="802.6" height="418.6" rx="19.3" fill="none" stroke="url(#holoRim)" stroke-opacity="0.45" stroke-width="1.25"/>
  <path d="M 22 30 V 20 H 32 M 798 30 V 20 H 788 M 22 402 V 412 H 32 M 798 402 V 412 H 788" fill="none" stroke="#00E5FF" stroke-opacity="0.45" stroke-width="1.3" stroke-linecap="round"/>

  <!-- Orbital Top HUD Bar -->
  <g transform="translate(34, 24)">
    <circle cx="8" cy="8" r="7" fill="none" stroke="#00E5FF" stroke-opacity="0.45" stroke-width="1"/>
    <circle cx="8" cy="8" r="2.8" fill="#00E5FF">
      <animate attributeName="opacity" values="1;0.3;1" dur="2s" repeatCount="indefinite"/>
    </circle>
    <text x="24" y="12.5" fill="#F0F6FC" font-family="${FONT}" font-size="14.5" font-weight="700" letter-spacing="0.2">Holographic 3D Contribution Terrain</text>
    <text x="292" y="12" fill="#5D728F" font-family="${MONO}" font-size="9.8" font-weight="600" letter-spacing="1">// LIDAR 52W</text>
  </g>

  <!-- Right Live Telemetry Chips -->
  <rect x="522" y="21" width="130" height="22" rx="11" fill="#10DC86" fill-opacity="0.12" stroke="#10DC86" stroke-opacity="0.4" stroke-width="1"/>
  <text x="587" y="35.2" text-anchor="middle" fill="#6EE7B7" font-family="${MONO}" font-size="9.6" font-weight="700">${totalContributions} CONTRIBUTIONS</text>

  <rect x="662" y="21" width="124" height="22" rx="11" fill="#A78BFA" fill-opacity="0.12" stroke="#A78BFA" stroke-opacity="0.4" stroke-width="1"/>
  <text x="724" y="35.2" text-anchor="middle" fill="#DDD6FE" font-family="${MONO}" font-size="9.6" font-weight="700">${activeDays} ACTIVE DAYS</text>

  <!-- Floating Isometric Crystal Landscape -->
  ${plinthSvg}
  ${barsSvg}
  ${beamsSvg}
  ${monthLabelsSvg}
  ${peakCalloutSvg}

  <!-- Bottom Holographic Spectrum Telemetry Bar -->
  <line x1="34" y1="384" x2="786" y2="384" stroke="#182538" stroke-width="1"/>

  <text x="34" y="405" fill="#6E829B" font-family="${MONO}" font-size="9.8" font-weight="700" letter-spacing="0.8">SPECTRUM</text>
  <rect x="106" y="397" width="134" height="8" rx="4" fill="url(#spectrumBar)" stroke="#23334B" stroke-width="0.8"/>
  <text x="249" y="405" fill="#6EE7B7" font-family="${MONO}" font-size="9.5" font-weight="700">PEAK</text>

  <circle cx="536" cy="401.5" r="3" fill="#00E5FF">
    <animate attributeName="opacity" values="1;0.25;1" dur="1.8s" repeatCount="indefinite"/>
  </circle>
  <text x="546" y="405" fill="#8EA2BA" font-family="${MONO}" font-size="9.8" font-weight="600" letter-spacing="0.6">SCAN ACTIVE · PEAK MONTH: ${esc(peakMonth.label.toUpperCase())}</text>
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
