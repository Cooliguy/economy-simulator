import React, { useState } from "react";
import { createUseStyles } from "react-jss";
import AdBanner from "../../components/ad/adBanner";
import CatalogFilters from "../../components/catalogFilters";
import CatalogLegend from "../../components/catalogLegend";
import CatalogPageInput from "../../components/catalogPageInput";
import CatalogPageNavigation from "../../components/catalogPageNavigation";
import CatalogPageResults from "../../components/catalogPageResults";
import CatalogPageStore from "../../stores/catalogPage";
import { pageTitle } from "../../lib/brand";

const useStyles = createUseStyles({
  title: {
    fontWeight: 700,
    fontSize: '32px',
    marginBottom: '12px',
    color: '#343434',
  },
  catalogContainer: {
    backgroundColor: '#fff',
    padding: '2px 4px',
  },
})

const CatalogPage = props => {
  const s = useStyles();
  // phones: the filters and legend fold away under a button, so the items come first
  const [moreOpen, setMoreOpen] = useState(false);
  return <CatalogPageStore.Provider>
      <div className='container mt-4'>
        <AdBanner/>
        <div className={s.catalogContainer}>
          <div className='row mt-2'>
            <div className='col-12 col-md-4 col-lg-2'>
              <h1 className={s.title}>Catalog</h1>
            </div>
            <div className='col-12 col-md-8 col-lg-10'>
              <CatalogPageInput/>
            </div>
          </div>
          <div className='row'>
            <div className='col-12 col-md-4 col-lg-2 rer-catalog-side'>
              <div className='divider-right'>
                <div className='pe-2'>
                  <CatalogPageNavigation/>
                  <button type='button' className='btn btn-outline-secondary btn-sm w-100 mt-2 mb-2 d-md-none' onClick={() => setMoreOpen(!moreOpen)}>
                    {moreOpen ? 'Hide filters' : 'Filters and legend'}
                  </button>
                  <div className={'rer-catalog-more' + (moreOpen ? ' open' : '')}>
                    <CatalogFilters/>
                    <CatalogLegend/>
                  </div>
                </div>
              </div>
            </div>
            <div className='col-12 col-md-8 col-lg-10'>
              <CatalogPageResults/>
            </div>
          </div>
        </div>
      </div>
    </CatalogPageStore.Provider>
}

CatalogPage.getInitialProps = () => {
  return {
    title: pageTitle('Catalog'),
  }
}

export default CatalogPage;