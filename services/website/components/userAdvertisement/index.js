import { at } from "lodash";
import { useEffect, useRef, useState } from "react";
import { createUseStyles } from "react-jss";
import request, { getBaseUrl } from "../../lib/request";
import { adTypes } from "./constants";
import Link from "../link";

const useStyles = createUseStyles({
  adWrapper: {

  },
  adImage: {
    width: '100%',
    height: 'auto',
    margin: '0 auto',
    display: 'block',
    '@media(max-width: 800px)': {
      paddingTop: '10px',
      paddingBottom: '10px',
    },
  },
})

/**
 * User advertisement iframe
 * @param {{type: number}} props 
 */
const UserAdvertisement = props => {
  const info = adTypes[props.type];
  const [imageUrl, setImageUrl] = useState(null);
  const [link, setLink] = useState(null);
  const [title, setTitle] = useState(null);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [noAd, setNoAd] = useState(false);
  const s = useStyles();

  // I HATE IFRAMES I HATE IFRAMES I HATE IFRAMES I HATE IFRAMES
  useEffect(() => {
    request('GET', `${getBaseUrl()}/user-sponsorship/${props.type}`).then(adData => {
      const doc = new DOMParser().parseFromString(adData.data, 'text/html');
      const imageElements = doc.getElementsByTagName('img');
      const aTags = doc.getElementsByTagName('a');
      if (!imageElements.length || !aTags.length) {
        setNoAd(true); // nothing to show: don't keep an empty box
        return;
      }
      const imageUrl = imageElements[0].getAttribute('src');
      const link = aTags[0].getAttribute('href');
      const adTitle = aTags[0].getAttribute('title');
      if (!imageUrl || !link || !adTitle) {
        console.error('[error] could not get an attribute from iframe: ', imageUrl, link, adTitle);
        return;
      }
      setImageUrl(imageUrl);
      setTitle(adTitle);
      setLink(link);
    }).catch(e => {
      console.error('[error] could not load user ad:', e);
      setNoAd(true);
    })
  }, []);

  // TODO: calculate correct height of ad when current screen width is smaller than ad width. The height is way too big on mobile.
  if (!info) throw new Error(`unexpected adType: ${props.type}`);
  // While loading, keep the ad's space (scaled down with the screen, so phones don't get a tall empty box)
  const space = { width: '100%', maxWidth: info.width + 'px', maxHeight: info.height + 'px', aspectRatio: info.width + ' / ' + info.height, margin: '0 auto' };
  // no ad to show: computers keep the empty slot (the classic layout), phones drop it (styles/mobile.css)
  if (noAd) return <div className='rer-ad-empty' style={{ width: '100%', height: info.height }}/>;
  if (!imageUrl) {
    return <div className='rer-ad-loading' style={space}/>
  }
  return <div className={s.adWrapper} style={imageLoaded ? undefined : space}>
    <Link href={link || '#'}>
      <a title={title}>
        <img onLoad={() => { setImageLoaded(true) }} src={imageUrl} className={s.adImage} style={{ maxWidth: info.width, maxHeight: info.height }}/>
      </a>
    </Link>
  </div>
}

export default UserAdvertisement;