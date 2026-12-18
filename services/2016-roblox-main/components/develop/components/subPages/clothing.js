import React, { useEffect, useRef, useState } from "react";
import { createUseStyles } from "react-jss";
import { getCreatedItems, uploadAsset } from "../../../../services/develop";
import AuthenticationStore from "../../../../stores/authentication";
import ActionButton from "../../../actionButton";
import AssetList from "../assetList";

const detailsMap = {
  2: {
    name: 'T-Shirt',
    namePlural: 'T-Shirts',
    title: 'a T-Shirt',
    templateUrl: '',
    fileLabel: '.png or .jpeg',
    help: 'Your picture is shown on the front of the torso, over any shirt.',
  },
  11: {
    name: 'Shirt',
    namePlural: 'Shirts',
    title: 'a Shirt',
    templateUrl: '/img/clothing-template.png',
    fileLabel: '585 x 559 .png',
    help: 'Draw your shirt on the template: the torso panels and both arms. Leave parts transparent to show the body colour.',
  },
  12: {
    name: 'Pants',
    namePlural: 'pants',
    title: 'Pants',
    templateUrl: '/img/clothing-template.png',
    fileLabel: '585 x 559 .png',
    help: 'Pants use the same template as shirts: the torso panels and both legs. Shirts are drawn over pants on the torso.',
  },
  18: {
    name: 'Face',
    namePlural: 'faces',
    title: 'a Face',
    fileLabel: '.png (square, 32 to 1024 pixels)',
    help: 'Your picture goes on the front of the head. Use a transparent background so the skin colour shows through.',
  },
  3: {
    name: 'Audio',
    namePlural: 'audio',
    title: 'Audio',
    fileLabel: '.mp3 or .ogg file',
    subtext: `Audio uploads cost 350 Rebux regardless of size, however this will change in the future. Audio uploads must be less than 7 minutes and smaller than 19.5 MB.`,
  },
  1: {
    name: 'Image',
    namePlural: 'images',
    title: 'Image',
    fileLabel: '.png or .jpeg',
  },
}

const useStyles = createUseStyles({
  subtext: {
    color: '#d2d2d2',
    fontSize: '14px',
    marginLeft: '8px',
  },
  inputItemName: {
    width: 'calc(100% - 200px)',
    marginLeft: '28px',
  },
})

const Clothing = props => {
  const { id, groupId } = props;
  const details = detailsMap[id];

  const auth = AuthenticationStore.useContainer();

  const [feedback, setFeedback] = useState(null);
  const [locked, setLocked] = useState(false);
  const [assetList, setAssetList] = useState(null);
  const nameRef = useRef(null);
  /**
   * @type {React.Ref<HTMLInputElement>}
   */
  const fileRef = useRef(null);

  const onSubmit = e => {
    e.preventDefault();
    if (locked) return;
    if (!fileRef.current.files.length) return setFeedback('You must select a file');
    if (!nameRef.current.value) return setFeedback('You must specify a name');
    let image = fileRef.current.files[0];
    if (image.size >= 8e+7) return setFeedback('The file is too large');
    if (image.size === 0) return setFeedback('The file is empty');

    setLocked(true);
    uploadAsset({
      name: nameRef.current.value,
      assetTypeId: id,
      file: image,
      groupId,
    }).then(() => {
      window.location.reload();
    }).catch(e => {
      setFeedback(e.message);
      setLocked(false);
    })
  }

  useEffect(() => {
    setAssetList(null);
    if (!auth.userId && !groupId) return;
    getCreatedItems({
      limit: 100,
      cursor: '',
      assetType: id,
      groupId,
    }).then(d => {
      setAssetList(d);
    });
  }, [auth.userId, id, groupId]);

  const s = useStyles();

  if (!details) return null;
  return <div className='row'>
    <div className='col-12'>
      <h2>Create {details.title}</h2>
      {details.help ? <p>{details.help} Uploads are checked by staff before anyone can see them.</p> : null}

      {details.subtext ? <p>{details.subtext}</p> : null}
    </div>
    <div className='col-12'>
      <div className='ms-4 me-4 mt-4'>
        {details.templateUrl ? <p>Did you use the template? If not, <a href={details.templateUrl}>download it here</a>.</p> : null}
        <p>Find your {details.fileLabel}: <input ref={fileRef} type='file'/> {feedback && <span className='text-danger'>{feedback}</span>}</p>
        <p>{details.name} Name: <input ref={nameRef} type='text' className={s.inputItemName}/></p>
        <div className='float-left'>
          <ActionButton disabled={locked} label='Upload' onClick={onSubmit}/>
        </div>
      </div>
    </div>
    <div className='col-12 mt-4'>
      {assetList ? (
        assetList.data.length === 0 ?
          <p>You haven't created any {details.namePlural.toLowerCase()}.</p>
          : <AssetList assets={assetList.data}/>
      ) : null}
    </div>
  </div>
}

export default Clothing;