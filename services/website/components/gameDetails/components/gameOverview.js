import React from "react";
import { createUseStyles } from "react-jss";
import AuthenticationStore from "../../../stores/authentication";
import GearDropdown from "../../gearDropdown";
import GameDetailsStore from "../stores/gameDetailsStore";
import BuilderDetails from "./builderDetails";
import dayjs from "dayjs";
import GameThumbnails from "./gameThumbnails";
import PlayButton from "./playButton";
import Vote from "./vote";
import Favorite from "../../catalogDetailsPage/components/favorite";

const useStyles = createUseStyles({
  gameTitle: {
    fontWeight: 700,
    fontSize: '30px',
    color: '#343434',
  },
  sideCard: {
    background: '#f2f2f2',
    border: '1px solid #c3c3c3',
    borderRadius: '4px',
    padding: '14px',
    height: '100%',
  },
  quickStats: {
    fontSize: '13px',
    marginTop: '12px',
    '& td': { padding: '2px 0', verticalAlign: 'top' },
    '& td:first-child': { color: '#757575', paddingRight: '12px', whiteSpace: 'nowrap' },
  },
})

/** Visits, last update and server size at a glance, next to the Play button. */
const QuickStats = props => {
  const store = GameDetailsStore.useContainer();
  const s = useStyles();
  const u = store.universeDetails;
  if (!u) return null;
  return <table className={s.quickStats}><tbody>
    <tr><td>Visits</td><td>{u.visits.toLocaleString()}</td></tr>
    <tr><td>Updated</td><td>{dayjs(u.updated).fromNow()}</td></tr>
    <tr><td>Server size</td><td>{u.maxPlayers.toLocaleString()} players</td></tr>
  </tbody></table>
}

const GameOverview = props => {
  const s = useStyles();
  const store = GameDetailsStore.useContainer();
  const auth = AuthenticationStore.useContainer();
  const showGear = store.details.creatorType === 'User' && store.details.creatorTargetId === auth.userId;

  return <div className='row'>
    <div className={showGear ? 'col-12 col-lg-10' : 'col-12'}>
      <h1 className={s.gameTitle}>{store.details.name}</h1>
    </div>
    {
      showGear && <div className='col-12 col-lg-2'>
        <GearDropdown options={
          [
            {
              name: 'Configure',
              url: `/places/${store.details.id}/update`,
            }
          ]
        } />
      </div>
    }
    <div className='col-12 col-lg-8'>
      <GameThumbnails/>
    </div>
    <div className='col-12 col-lg-4 mt-3 mt-lg-0'>
      <div className={s.sideCard}>
        <BuilderDetails creatorId={store.details.creatorTargetId} creatorName={store.details.creatorName} creatorType={store.details.creatorType}/>
        <div className='mt-3'/>
        <PlayButton placeId={store.details.id}/>
        <Vote />
        <QuickStats />
        <div className='divider-top mt-2 mb-2'/>
        {store.universeDetails ? <Favorite assetId={store.details.id} favoriteCount={store.universeDetails.favoritedCount} /> : null}
      </div>
    </div>
  </div>
}

export default GameOverview;