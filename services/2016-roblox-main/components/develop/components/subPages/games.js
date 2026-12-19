import { useEffect, useState } from "react";
import { createUseStyles } from "react-jss";
import {createGame, getGameUrl, getGroupGames, getUserGames} from "../../../../services/games";
import AuthenticationStore from "../../../../stores/authentication";
import useButtonStyles from "../../../../styles/buttonStyles";
import ActionButton from "../../../actionButton";
import AssetList from "../assetList";

const useStyles = createUseStyles({

});

const GamesSubPage = props => {
  const s = useStyles();
  const buttonStyles = useButtonStyles();
  const [games, setGames] = useState(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(null);

  const onCreate = () => {
    if (creating) return;
    setCreating(true);
    setCreateError(null);
    createGame().then(data => {
      window.location.href = getGameUrl({ placeId: data.placeId, name: 'Place' });
    }).catch(e => {
      const msg = e.response && e.response.data && e.response.data.errors && e.response.data.errors[0] && e.response.data.errors[0].message;
      setCreateError(msg || 'Could not create a game right now. Try again in a minute.');
      setCreating(false);
    });
  };
  const auth = AuthenticationStore.useContainer();

  useEffect(() => {
    setGames(null);

    if (props.groupId) {
      getGroupGames({
        groupId: props.groupId,
        cursor: '',
      }).then(data => setGames(data));
    }else if (auth.userId) {
      getUserGames({
        userId: auth.userId,
        cursor: '',
      }).then(data => setGames(data));
    }
  }, [auth.userId, props.groupId]);

  return <div className='row'>
    <div className='col-12'>
      {props.groupId ? null : <ActionButton className={buttonStyles.buyButton + ' w-auto ms-0'} label={creating ? 'Creating...' : 'Create New Game'} disabled={creating} onClick={onCreate}/>}
      {createError ? <p className='text-danger mt-2'>{createError}</p> : null}
      {props.groupId ? null : <p className='mt-2 mb-0'>New games start as a baseplate. Edit them in the RE:R app: sign in, then press Edit on the game.</p>}
      <h2 className='mt-2'>Games</h2>
      {
        games ? (games.data.length === 0 ? <p className='mt-4'>You haven't created any games.</p> : <AssetList assets={games.data.map(v => {
          return {
            assetId: v.rootPlace.id,
            assetType: 9,
            name: v.name,
            universeId: v.id,

            // todo:
            isPublic: true,

          }
        })}/>) : null
      }
    </div>
  </div>
}

export default GamesSubPage;