import gameDetailsStore from "../stores/gameDetailsStore";
import {useEffect, useState} from "react";
import {multiGetGameVotes, voteOnGame} from "../../../services/games";
import {createUseStyles} from "react-jss";

const useStyles = createUseStyles({
  redBg: {
    background: '#CE645B',
    width: '100%',
    height: '5px',
  },
  greenBg: {
    background: '#52A846',
    height: '5px',
  },
  voteButton: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    background: '#fff',
    border: '1px solid #c3c3c3',
    borderRadius: '4px',
    padding: '6px 0',
    fontSize: '14px',
    fontWeight: 600,
    color: '#343434',
    cursor: 'pointer',
    '&:hover': {
      borderColor: '#00a2ff',
      background: '#f5fbff',
    },
  },
  liked: {
    fontSize: '12px',
    color: '#757575',
  },
});

const Vote = props => {
  const s= useStyles();
  const store = gameDetailsStore.useContainer();
  const [votes, setVotes] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [locked, setLocked] = useState(false);

  const loadVotes = () => {
    if (store.universeDetails && store.universeDetails.id) {
      multiGetGameVotes({universeIds: [store.universeDetails.id]}).then(data => {
        setVotes(data[0]);
      })
    }
  }
  useEffect(() => {
    loadVotes();
  }, [store.universeDetails]);

  const submitVote = (didUpvote) => {
    if (locked) return;
    setLocked(true);
    setFeedback(null);

    voteOnGame({universeId: store.universeDetails.id, isUpvote: didUpvote}).then(result => {
      loadVotes();
    }).catch(e => {
      if (!e.response || !e.response.data || !e.response.data.errors) {
        setFeedback('An unknown error has occurred. Try again.');
        return
      }
      const status = e.response.status;
      const err = e.response.data.errors[0];
      const code = err.code;
      const msg = err.message;
      if (status === 403 && code === 6) {
        setFeedback('You must play this game before you can vote on it.');
      }else if (status === 400 && (code === 3 || code === 2)) {
        setFeedback('You cannot vote on this game.');
      }else if (status === 429 && code === 5) {
        setFeedback('Too many attempts to vote. Try again later.');
      }else if(msg) {
        setFeedback(msg);
      }
    }).finally(() => {
      setLocked(false);
    })
  }
  if (votes !== null) {
    const total = votes.upVotes + votes.downVotes;
    const greenPercent = total ? Math.round((votes.upVotes / total) * 100) : 0;
    return <div className={'mt-2 ' + (locked ? 'opacity-50' : '')}>
      {feedback ? <p className='text-danger mb-1 font-size-12'>{feedback}</p> : null}
      <div className='d-flex' style={{ gap: '8px' }}>
        <button type='button' className={s.voteButton} title='I like this game' onClick={() => submitVote(true)}>
          <span className='tiny-thumbs-up'/> {votes.upVotes.toLocaleString()}
        </button>
        <button type='button' className={s.voteButton} title="I don't like this game" onClick={() => submitVote(false)}>
          <span className='tiny-thumbs-down'/> {votes.downVotes.toLocaleString()}
        </button>
      </div>
      <div className={s.redBg + ' mt-2'} style={total ? undefined : { background: '#d6d6d6' }}>
        <div className={s.greenBg} style={{width: (total ? greenPercent : 0) + '%'}} />
      </div>
      <p className={s.liked + ' mb-0 mt-1'}>{total ? `${greenPercent}% liked \u00B7 ${total.toLocaleString()} votes` : 'No votes yet'}</p>
    </div>
  }

  return null;
}

export default Vote;