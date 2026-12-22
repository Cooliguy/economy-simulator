import { useEffect, useState } from "react";
import { createUseStyles } from "react-jss";
import NavigationStore from "../../../stores/navigation";
import { BRAND_NAME } from "../../../lib/brand";
import { getSeason, logoAssets } from "../../../lib/season";

// The artwork is designed for a dark background, so it sits on a dark badge in the (blue/grey) navbar.
const BADGE_BG = '#161f29';

const useLogoStyles = createUseStyles({
  badge: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    height: '32px',
    marginTop: '-1px',
    padding: '2px 8px 2px 4px',
    borderRadius: '6px',
    background: BADGE_BG,
    textDecoration: 'none',
    width: 'max-content',
  },
  desktop: {
    display: 'none',
    '@media(min-width: 1301px)': {
      display: 'flex',
    },
  },
  icon: {
    width: '28px',
    height: '28px',
    display: 'block',
  },
  wordmark: {
    height: '24px',
    width: 'auto',
    display: 'block',
  },
  mobile: {
    display: 'block',
    marginLeft: '40px',
    width: '32px',
    height: '32px',
    padding: '2px',
    borderRadius: '6px',
    background: BADGE_BG,
    '@media(min-width: 1301px)': {
      display: 'none',
    },
  },
  col: {
    // size to the logo instead of Bootstrap's 1/6 of the row, so the badge never clips its wordmark
    flex: '0 0 auto!important',
    width: 'auto!important',
    maxWidth: 'none!important',
    marginRight: '12px',
  },
  openSideNavMobile: {
    display: 'none',
    '@media(max-width: 1300px)': {
      display: 'block',
      float: 'left',
      height: '30px',
      width: '30px',
      cursor: 'pointer',
    },
  },
});

const Logo = () => {
  const s = useLogoStyles();
  const navStore = NavigationStore.useContainer();
  // Pick the season in the browser (local date). The server render and first paint use the standard logo,
  // so server and client HTML always match.
  const [season, setSeason] = useState(null);
  useEffect(() => {
    setSeason(getSeason());
  }, []);
  const assets = logoAssets(season);

  return <div className={`${s.col} col-2 col-lg-2 rer-nav-logo`}>
    <div className={s.openSideNavMobile + ' icon-menu'} onClick={() => {
      navStore.setIsSidebarOpen(!navStore.isSidebarOpen);
    }}></div>
    <a href='/home' className={`${s.badge} ${s.desktop}`} aria-label={BRAND_NAME + ' home'}>
      <img className={s.icon} src={assets.icon} alt='' />
      <img className={s.wordmark} src={assets.wordmark} alt={BRAND_NAME} />
    </a>
    <a href='/home' className={s.mobile} aria-label={BRAND_NAME + ' home'}>
      <img className={s.icon} src={assets.icon} alt={BRAND_NAME} />
    </a>
  </div>
}

export default Logo;
