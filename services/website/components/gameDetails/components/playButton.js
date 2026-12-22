import { useEffect, useState } from "react";
import { createUseStyles } from "react-jss";
import { launchGame } from "../../../services/games";
import AuthenticationStore from "../../../stores/authentication";
import useButtonStyles from "../../../styles/buttonStyles";
import ActionButton from "../../actionButton";

const useStyles = createUseStyles({
  buttonWrapper: {
    width: '100%',
  },
  button: {
    width: '100%',
    paddingTop: '10px',
    paddingBottom: '10px',
    fontSize: '24px!important',
    fontWeight: 700,
    borderRadius: '4px',
  },
  browserButton: {
    width: '100%',
    marginTop: '6px',
    paddingTop: '6px',
    paddingBottom: '6px',
    fontSize: '16px!important',
    borderRadius: '4px',
  },
})

/** Where the browser player lives (built from services/rer-web-player). */
export const browserPlayUrl = placeId => '/rer-play/play.html?placeId=' + encodeURIComponent(placeId);

/**
 * True on phones and tablets: they play in the browser, since the RE:R app is for computers. iPads ask for the
 * desktop site and say "Macintosh", but a Mac has no touch screen.
 */
const isTouchDevice = () => {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const iPad = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
  return coarse || iPad || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

/**
 * Play button
 * @param {{placeId: number}} props 
 * @returns 
 */
const PlayButton = props => {
  const [error, setError] = useState(null);
  const auth = AuthenticationStore.useContainer();
  const s = useStyles();
  const buttonStyles = useButtonStyles();
  const [launched, setLaunched] = useState(null);
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(isTouchDevice()), []);
  /** Go to the browser player, if this site has built it. */
  const openBrowserPlayer = () => {
    setError(null);
    fetch(browserPlayUrl(props.placeId), { method: 'HEAD', credentials: 'same-origin' }).then(r => {
      if (r.ok) {
        window.location.href = browserPlayUrl(props.placeId);
        return;
      }
      setError('Playing in the browser is not set up on this site yet. Ask the site owner to update it, or play on a computer with the RE:R app.');
    }).catch(() => setError('Could not reach the website. Check your internet, then try again.'));
  }
  const onClick = e => {
    e && e.preventDefault && e.preventDefault();
    if (!auth.isAuthenticated) {
      window.location.href = '/Login';
      return
    }
    setError(null);
    if (touch) return openBrowserPlayer(); // phones and tablets: play right here in the browser
    launchGame({
      placeId: props.placeId,
    }).then(result => {
      setLaunched(result);
    }).catch(e => {
      setError(e.message);
    });
  }

  return <div className='row'>
    <div className={'col-12 ' + s.buttonWrapper}>
      {error && <p className='text-danger mb-1 mt-1'>{error}</p>}
      <ActionButton label={'\u25B6  Play'} className={s.button + ' ' + buttonStyles.buyButton} onClick={onClick}></ActionButton>
      {launched && <p className='mb-1 mt-1' style={{ fontSize: '12px' }}>
        Opening the RE:R app... Nothing happened? <a href={launched.url}>Click here to open RE:R</a>.
        {' '}Not installed? {launched.downloadUrl ? <a href={launched.downloadUrl}>Download the app</a> : 'Ask a staff member for the app installer'}, then press Play again.
      </p>}
      {!touch && auth.isAuthenticated && <>
        <ActionButton label='Play in browser' className={s.browserButton + ' ' + buttonStyles.continueButton} onClick={openBrowserPlayer}></ActionButton>
        <p className='mb-1 mt-1' style={{ fontSize: '12px' }}>Same game, nothing to download or install.</p>
      </>}
    </div>
  </div>
}

export default PlayButton;