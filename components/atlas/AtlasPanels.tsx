import land from './land.json';

export default function AtlasPanels() {
  return (
    <>
      <div className="intro">
        <div>
          <h1>
            Validator <em>atlas</em>
          </h1>
          <p>Explore the geography and stake of Monad validators.</p>
        </div>
        <div className="snapshot">
          <span>MonadInfra registry</span>
          <span id="fresh">Connecting</span>
          <time id="stamp"></time>
        </div>
      </div>
      <div className="notice" id="notice" role="status" hidden></div>
      <div className="metric-strip" aria-label="Registry overview">
        <div>
          <span>Registered validator IDs</span>
          <strong id="total">—</strong>
        </div>
        <div>
          <span>In consensus</span>
          <strong id="consensus">—</strong>
        </div>
        <div>
          <span>Countries reported</span>
          <strong id="countries">—</strong>
        </div>
        <div>
          <span>Mapped validators</span>
          <strong id="coverage">—</strong><small id="coverage-pct">—</small>
        </div>
      </div>
      <div className="workspace">
        <section className="panel map-panel open" id="map-panel" aria-labelledby="map-title">
          <div className="panel-head">
            <div className="head-title">
              <i className="icon" data-icon="globe"></i>
              <h2 id="map-title">Validator map</h2>
            </div>
            <button
              id="map-toggle"
              className="mobile-toggle"
              aria-controls="map-content"
              aria-expanded="true"
            >
              Hide map
            </button>
            <div className="map-tools">
              <label className="sr" htmlFor="geo-metric">Map and country chart metric</label><select id="geo-metric"><option value="count">Validator count</option><option value="stake">Active stake</option></select>
              <label className="sr" htmlFor="place">
                Choose city
              </label>
              <select id="place">
                <option value="">All cities</option>
              </select>
            </div>
          </div>
          <div id="map-content">
            <div className="chart-area">
              <svg
                id="map"
                viewBox="0 0 720 284"
                aria-label="World map of reported validator cities"
                role="group"
              >
                <defs>
                  <pattern id="dots" width="3.7" height="3.7" patternUnits="userSpaceOnUse">
                    <circle cx="1.85" cy="1.85" r="1" fill="#828e79" />
                  </pattern>
                  <pattern id="honey" width="16" height="27.72" patternUnits="userSpaceOnUse">
                    <path
                      d="M4 0h8l4 6.93-4 6.93H4L0 6.93zM12 13.86l4 6.93-4 6.93H4L0 20.79l4-6.93"
                      fill="none"
                      stroke="#828c76"
                      strokeWidth=".28"
                      opacity=".22"
                    />
                  </pattern>
                  <pattern id="grid" width="60" height="40" patternUnits="userSpaceOnUse">
                    <path d="M60 0H0V40" fill="none" stroke="#363c34" strokeWidth=".55" />
                  </pattern>
                </defs>
                <g id="world">
                  <rect width="720" height="284" fill="url(#honey)" />
                  <rect width="720" height="284" fill="url(#grid)" />
                  <path
                    id="land"
                    d={land}
                    fill="url(#dots)"
                    stroke="#77836d"
                    strokeWidth=".34"
                    fillRule="evenodd"
                  />
                  <g id="markers"></g>
                </g>
              </svg>
              <div className="zoom" role="group" aria-label="Map controls">
                <button id="plus" aria-label="Zoom in">
                  +
                </button>
                <button id="minus" aria-label="Zoom out">
                  −
                </button>
                <button id="reset" aria-label="Reset map view">
                  <i className="icon" data-icon="fit"></i>
                </button>
              </div>
            </div>
            <div className="map-foot">
              <span>
                <i className="legend-dot"></i>Validator city
              </span>
              <span>
                <i className="legend-ring"></i>Selected
              </span>
              <small id="geo-note">City-level locations</small>
            </div>
          </div>
        </section>
        <section className="panel explorer" id="explorer" aria-labelledby="explorer-title">
          <div className="panel-head">
            <div className="head-title">
              <i className="icon" data-icon="layers"></i>
              <h2 id="explorer-title">Validator explorer</h2>
            </div>
          </div>
          <div className="explorer-in">
            <div className="search">
              <i className="icon" data-icon="search"></i>
              <label className="sr" htmlFor="query">
                Search by name, ID or address
              </label>
              <input
                id="query"
                type="search"
                placeholder="Name, ID or address"
                autoComplete="off"
                spellCheck={false}
              />
              <kbd>/</kbd>
            </div>
            <div className="tabs" role="group" aria-label="Validator list">
              <button id="all" aria-pressed="true">
                All validators
              </button>
              <button id="saved" aria-pressed="false">
                Saved <span id="saved-count">0</span>
              </button>
            </div>
            <div id="filter"></div>
            <div id="card"></div>
            <div className="result-head">
              <span id="result-count" aria-live="polite"></span>
              <span id="result-loc">Registry ID</span>
            </div>
            <div id="results" className="results"></div>
          </div>
        </section>
      </div>
      <div className="distribution">
        <section className="panel">
          <div className="panel-head">
            <div className="head-title">
              <i className="icon" data-icon="globe"></i>
              <h2>Geographic distribution</h2>
            </div>
            <span className="unit" id="geo-unit">Share of registered IDs</span>
          </div>
          <div className="inside">
            <div id="country-bars"></div>
            <label className="sr" htmlFor="country">
              Filter validators by country
            </label>
            <select id="country">
              <option value="">All countries</option>
            </select>
          </div>
        </section>
        <section className="panel">
          <div className="panel-head">
            <div className="head-title">
              <i className="icon" data-icon="chart"></i>
              <h2>Stake concentration</h2>
            </div>
            <span className="unit">MON</span>
          </div>
          <div className="inside">
            <div className="concentration">
              <strong id="share">—</strong>
              <span>
                of registry stake held by
                <br />
                the top 10 validators
              </span>
            </div>
            <div id="stake-bars"></div>
          </div>
        </section>
      </div>
    </>
  );
}
