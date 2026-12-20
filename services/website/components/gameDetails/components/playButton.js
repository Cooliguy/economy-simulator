import { useState } from "react";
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
})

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
  const onClick = e => {
    e && e.preventDefault && e.preventDefault();
    if (!auth.isAuthenticated) {
      window.location.href = '/Login';
      return
    }
    setError(null);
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
    </div>
  </div>
}

export default PlayButton;