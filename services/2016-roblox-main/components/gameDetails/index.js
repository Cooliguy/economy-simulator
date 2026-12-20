// reference: https://web.archive.org/web/20150228101148mp_/http://www.roblox.com/Work-at-a-Pizza-Place-place?id=192800
import React, { useEffect, useState } from "react";
import { createUseStyles } from "react-jss";
import AdBanner from "../ad/adBanner";
import AdSkyscraper from "../ad/adSkyscraper";
import Comments from "../catalogDetailsPage/components/comments";
import Recommendations from "../catalogDetailsPage/components/recommendations";
import Tabs2016 from "../tabs2016";
import GameOverview from "./components/gameOverview";
import GameServers from "./components/gameServers";
import Description from "./components/description";
import GameStats from "./components/gameStats";
import GameDetailsStore from "./stores/gameDetailsStore"

const useStyles = createUseStyles({
  gameContainer: {
    backgroundColor: '#fff',
    padding: '4px 8px',
    overflow: 'hidden',
  }
})

const tabNames = ['About', 'Servers', 'Comments', 'Recommendations'];

const GameDetails = props => {
  const { details } = props;
  const s = useStyles();

  const store = GameDetailsStore.useContainer();
  const [tab, setTab] = useState('About');
  useEffect(() => {
    store.setDetails(details);
  }, [props]);

  if (!store.details) return null;
  return <div className='container'>
    <AdBanner></AdBanner>
    <div className={s.gameContainer}>
      <div className='row mt-2'>
        <div className='col-12 col-lg-10'>
          <GameOverview></GameOverview>
          <div className='row mt-4'>
            <div className='col-12'>
              <Tabs2016 options={tabNames} onChange={setTab}></Tabs2016>
              <div className='mt-3'>
                {tab === 'About' && <div className='row'>
                  <div className='col-12 col-lg-8'><Description></Description></div>
                  <div className='col-12 col-lg-4'><GameStats></GameStats></div>
                </div>}
                {tab === 'Servers' && <GameServers></GameServers>}
                {tab === 'Comments' && <Comments assetId={details.id}></Comments>}
                {tab === 'Recommendations' && <Recommendations assetId={details.id} assetType={9}></Recommendations>}
              </div>
            </div>
          </div>
        </div>
        <div className='d-none d-lg-flex col-2'>
          <AdSkyscraper></AdSkyscraper>
        </div>
      </div>
    </div>
  </div>
}

export default GameDetails;