import { useId, useState, type FormEvent } from 'react';
import { ArrowRight, Moon, Sun } from 'lucide-react';
import { api, setToken } from '../cloud';
import { useUiTheme } from '../theme';

const destinations = [
  {
    short: '维港', title: '香港 · 维港三日漫游', waterLabel: 'VICTORIA HARBOUR',
    coordinates: '22° 17′ N   114° 10′ E',
    night: ['#121b22', '#222a2b', '#a78e64', '#ffe5a7', '#e6a33c'],
    day: ['#bfcdd5', '#dddacd', '#7b7667', '#65410e', '#bf842d'],
    coast: 'M0 0H960V207L892 231 846 217 796 251 734 236 670 272 613 269 590 321 544 330 524 403 466 418 455 390 397 384 368 360 301 387 230 360 202 296 125 283 90 311 0 303Z M0 652L139 621 260 633 323 580 406 598 456 557 510 557 551 519 650 501 717 455 788 461 816 430 892 439 960 402V800H0Z M120 495L173 455 219 480 220 529 181 544 132 531Z',
    route: 'M328 643 C356 605 364 597 425 568 S543 532 569 511 C571 477 550 437 524 403 C521 372 534 351 553 326 S612 288 650 291 C711 295 726 258 772 226',
    stations: [[328,643,'坚尼地城',12,20],[425,568,'中环',-40,-14],[569,511,'湾仔',14,20],[524,403,'尖沙咀',-60,-13],[553,326,'佐敦',-44,-8],[650,291,'油麻地',10,22],[772,226,'旺角',12,-12]],
    water: [665, 415],
  },
  {
    short: '湘南', title: '湘南海岸 · 镰仓与江之电', waterLabel: 'SAGAMI BAY',
    coordinates: '35° 19′ N   139° 29′ E',
    night: ['#101d2a', '#222d37', '#6e9cb7', '#dbf6ff', '#69baf4'],
    day: ['#c3d8e4', '#e0e9e5', '#7293a4', '#164d6f', '#5599c6'],
    coast: 'M0 0H960V480L891 497 844 511 754 503 693 525 622 510 591 540 524 561 476 545 431 558 375 545 335 558 286 539 211 541 135 555 95 550 0 575Z M274 621L313 600 341 612 357 641 334 661 285 654Z',
    route: 'M318 633 C325 595 340 553 357 510 C390 518 436 549 475 516 S544 474 590 492 C613 466 669 460 700 483 C748 497 770 452 790 433 S819 377 818 337',
    stations: [[318,633,'江之岛',12,20],[357,510,'江之岛站',-62,-15],[475,516,'镰仓高校前',-48,-16],[590,492,'七里滨',-20,26],[700,483,'稻村崎',-19,-18],[790,433,'长谷',12,15],[818,337,'镰仓',12,-12]],
    water: [657, 641],
  },
  {
    short: '冰岛', title: '冰岛南岸 · 黄金圈与黑沙滩', waterLabel: 'NORTH ATLANTIC',
    coordinates: '63° 47′ N   19° 45′ W',
    night: ['#1a1728', '#2e2833', '#ab8196', '#ffdbe7', '#ed78a2'],
    day: ['#cac5d7', '#e6dedf', '#9a7a89', '#812f56', '#bf6d94'],
    coast: 'M0 0H960V631L897 626 840 648 766 628 711 633 609 582 552 571 498 545 423 517 376 487 347 455 294 446 271 400 215 411 174 386 117 403 101 353 0 381Z M104 469L124 454 159 468 154 495 118 500Z',
    route: 'M290 393 C332 369 366 367 409 327 S455 268 502 254 C542 229 598 236 630 199 C625 279 589 348 554 391 C555 425 625 440 645 474 S699 515 735 535 C770 562 810 589 852 607',
    stations: [[290,393,'雷克雅未克',-18,25],[409,327,'辛格维利尔',-85,-17],[502,254,'间歇泉',-60,-9],[630,199,'黄金瀑布',13,-11],[554,391,'塞尔福斯',-66,19],[645,474,'塞里雅兰瀑布',10,-16],[735,535,'斯科加瀑布',13,-11],[852,607,'维克黑沙滩',-6,25]],
    water: [511, 664],
  },
] as const;

function Cartography({ map, dark }: { map: typeof destinations[number]; dark: boolean }) {
  const id = useId();
  const [sea, land, line, route, glow] = dark ? map.night : map.day;
  return <svg key={map.short} viewBox="0 0 960 800" preserveAspectRatio="xMidYMid slice" aria-hidden="true"
    className="absolute inset-y-0 right-0 h-full w-full md:w-[76%]">
    <defs>
      <pattern id={id + '-sea'} width="48" height="48" patternUnits="userSpaceOnUse">
        <path d="M0 48V0H48" fill="none" stroke={line} opacity=".24" />
      </pattern>
      <pattern id={id + '-roads'} width="124" height="96" patternUnits="userSpaceOnUse"
        patternTransform={map.short === '维港' ? 'rotate(-16)' : 'rotate(13)'}>
        <path d="M0 0H124M0 30L43 29 71 44H124M0 65H31L48 56H124M0 96V0M31 0V96M77 0L74 44 90 56V96M110 0V96"
          stroke={line} strokeWidth=".8" opacity=".36" fill="none" />
        <path d="M0 94H124M0 0V96" fill="none" stroke={line} strokeWidth="2" opacity=".45" />
      </pattern>
      <clipPath id={id + '-land'}><path d={map.coast} /></clipPath>
      <filter id={id + '-glow'} filterUnits="userSpaceOnUse" x="0" y="0" width="960" height="800">
        <feGaussianBlur stdDeviation="6" />
      </filter>
    </defs>
    <rect width="960" height="800" fill={sea} />
    <rect width="960" height="800" fill={`url(#${id}-sea)`} />
    <path d={map.coast} fill={land} stroke={line} strokeOpacity=".65" strokeWidth="1.25" />
    <g clipPath={`url(#${id}-land)`}>
      <rect width="960" height="800" fill={`url(#${id}-roads)`} opacity={map.short === '冰岛' ? .34 : 1} />
      {Array.from({ length: 10 }, (_, index) => <path key={index} transform={`translate(0 ${index * 13})`}
        d="M-40 177C141 145 190 230 317 175S442 109 558 136 712 199 806 139 918 43 990 61"
        fill="none" stroke={line} strokeWidth=".8" opacity=".26" />)}
      <path d="M-20 640C115 554 202 498 310 537S433 497 513 439 619 400 713 373 856 255 992 279M280 -30C192 124 369 230 441 268S640 305 678 170 837 110 988 70"
        fill="none" stroke={line} strokeWidth="3" strokeOpacity=".44" />
    </g>
    <text x={map.water[0]} y={map.water[1]} textAnchor="middle" fill={line}
      fontSize="13" letterSpacing="5">{map.waterLabel}</text>
    <g fill="none" strokeLinecap="round">
      <path d={map.route} stroke={glow} strokeWidth="13" opacity=".75" filter={`url(#${id}-glow)`} />
      <path d={map.route} stroke={route} strokeWidth="2.7" />
    </g>
    {map.stations.map(([x, y, label, dx, dy]) => <g key={label}>
      <circle cx={x} cy={y} r="9" fill={sea} fillOpacity=".9" stroke={route} strokeOpacity=".65" />
      <circle cx={x} cy={y} r="3.5" fill={route} />
      <text x={x + dx} y={y + dy} fontSize="13" fill={route} letterSpacing="1"
        paintOrder="stroke" stroke={land} strokeWidth="3" strokeLinejoin="round">{label}</text>
    </g>)}
  </svg>;
}

export default function CoverShowcase({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [theme, , toggleTheme] = useUiTheme();
  const [destination, setDestination] = useState(0);
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const map = destinations[destination];
  const dark = theme === 'dark';
  const inputClass = 'mt-1.5 w-full rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface-2)] px-3 py-2.5 text-sm outline-none focus:ring-1 focus:ring-[var(--ui-primary)]';

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      const { token } = await api<{ token: string }>(signup ? '/register' : '/login', {
        username: String(data.get('username')).trim(), password: data.get('password'),
      });
      setToken(token);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录请求失败，请重试');
    } finally {
      setBusy(false);
    }
  }

  return <main className="relative h-[100dvh] w-screen overflow-hidden bg-[var(--ui-bg)] font-ui text-[var(--ui-text)]">
    <Cartography map={map} dark={dark} />
    <div aria-hidden="true" className="pointer-events-none absolute inset-0"
      style={{ background: dark
        ? 'linear-gradient(90deg, rgba(22,22,24,0.97) 0%, rgba(22,22,24,0.90) 38%, rgba(22,22,24,0.22) 68%, rgba(22,22,24,0.05) 100%)'
        : 'linear-gradient(90deg, rgba(246,246,248,0.98) 0%, rgba(246,246,248,0.93) 38%, rgba(246,246,248,0.18) 68%, rgba(246,246,248,0.0) 100%)' }} />
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[var(--ui-bg)] via-[var(--ui-glass)] to-transparent md:hidden" />
    <div className="relative flex h-full flex-col overflow-y-auto px-5 sm:px-9 xl:px-14">
      <header className="flex shrink-0 items-center justify-between gap-3 py-5 sm:py-7">
        <div className="flex items-center gap-2.5 text-xs font-semibold uppercase tracking-[.19em]">
          <span className="h-2.5 w-2.5 shrink-0 bg-[var(--ui-text)]" /> RouteMap Studio
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden rounded-full border border-[var(--ui-border-strong)] bg-[var(--ui-glass)] px-3 py-1.5 text-xs sm:inline">
            封面路线 · {map.title}
          </span>
          <button type="button" className="studio-button h-9 w-9 border border-[var(--ui-border-strong)] bg-[var(--ui-glass)]"
            onClick={toggleTheme} aria-label={dark ? '切换日间主题' : '切换夜间主题'}>
            {dark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </div>
      </header>

      <section className="my-auto w-full max-w-[430px] self-center py-6 md:max-w-[min(42%,430px)] md:self-start">
        <p className="mb-3 text-[10px] font-semibold tracking-[.23em] text-[var(--ui-text-muted)]">PERSONAL CARTOGRAPHY WORKSPACE</p>
        <h1 className="font-iroha text-[clamp(2rem,3.1vw,3.25rem)] font-medium leading-[1.18] tracking-tight">
          将走过的轨迹，<br />雕琢成可收藏的地图。
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--ui-text-muted)]">规划行程、记录沿途站点，并与旅伴共同绘制路线。</p>

        <div className="mt-6 flex gap-6 border-b border-[var(--ui-border-strong)]" aria-label="账号操作">
          {[false, true].map(mode => <button key={String(mode)} type="button" aria-pressed={signup === mode}
            disabled={busy} onClick={() => { setSignup(mode); setError(''); }}
            className={`border-b-2 pb-2 text-sm ${signup === mode
              ? 'border-[var(--ui-primary)] font-semibold' : 'border-transparent text-[var(--ui-text-muted)]'}`}>
            {mode ? '创建账号' : '登录工作台'}
          </button>)}
        </div>
        <form onSubmit={authenticate} className="mt-4 grid gap-3">
          <label className="text-xs font-medium">用户名
            <input className={inputClass} name="username" autoComplete="username" required
              minLength={2} maxLength={32} placeholder="输入用户名" />
          </label>
          <label className="text-xs font-medium">密码
            <input key={String(signup)} className={inputClass} name="password" type="password" required
              autoComplete={signup ? 'new-password' : 'current-password'}
              minLength={8} maxLength={128} placeholder="至少 8 位" />
          </label>
          {error && <p role="alert" className="rounded-md bg-[var(--ui-danger-soft)] p-2 text-xs text-[var(--ui-danger)]">{error}</p>}
          <button disabled={busy} className="flex items-center justify-center gap-2 rounded-md bg-[var(--ui-primary)] px-3 py-2.5 text-sm font-semibold text-[var(--ui-primary-fg)] hover:bg-[var(--ui-primary-hover)] disabled:opacity-50">
            {busy ? '正在提交…' : signup ? '创建账号并进入' : '进入工作台'}<ArrowRight size={15} />
          </button>
        </form>
        <p className="mt-4 text-xs tabular-nums text-[var(--ui-text-muted)]">新用户默认 2.0 GB 云端空间 · 自动离线底图缓存</p>
      </section>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-3 py-4 sm:py-6">
        <span className="hidden rounded-full bg-[var(--ui-glass)] px-3 py-1.5 text-[10px] tracking-widest tabular-nums text-[var(--ui-text-muted)] lg:inline">{map.coordinates}</span>
        <div className="flex rounded-full border border-[var(--ui-border-strong)] bg-[var(--ui-glass)] p-1"
          role="group" aria-label="切换封面路线">
          {destinations.map((item, index) => <button key={item.short} type="button"
            aria-pressed={destination === index} onClick={() => setDestination(index)}
            className={`rounded-full px-3 py-1 text-xs ${destination === index
              ? 'bg-[var(--ui-surface-3)] font-semibold' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)]'}`}>
            {item.short}
          </button>)}
        </div>
      </footer>
    </div>
  </main>;
}
