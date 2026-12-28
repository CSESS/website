import React, { Component } from "react";
import { TITLE } from "../../../const";
import Loader from "../../loader";

import "./publicationPage.css";

const PUBLICATION_IMAGE_QUALITY = 90;

class publicationPage extends Component {
  constructor(props) {
    super(props);

    this.state = {
      publications: {},
    };
  }

  componentDidMount() {
    fetch("https://csess.su.hkust.edu.hk/api/publications.php")
      .then((response) => {
        return response.json();
      })
      .then((data) => {
        let pup = Object.groupBy(data, ({ session }) => session);
        this.setState({ publications: pup });
      });
  }

  renderPublicationsBySession(session) {
    const publications = this.state.publications;
    return publications[session].map((publication) => {
      return (
        <a
          href={publication.path}
          target="_blank"
          rel="noopener noreferrer"
          className="publication"
          key={publication.id}
        >
          <div className="publication-cover">
            <picture>
              <source
                srcSet={encodeURI(
                  `https://assets.csess.workers.dev/images/w_500,h_500,q_${PUBLICATION_IMAGE_QUALITY},to_avif/` +
                    publication.cover,
                )}
                type="image/avif"
              />
              <source
                srcSet={encodeURI(
                  `https://assets.csess.workers.dev/images/w_500,h_500,q_${PUBLICATION_IMAGE_QUALITY},to_webp/` +
                    publication.cover,
                )}
                type="image/webp"
              />
              <img
                src={publication.cover}
                alt={publication.title}
                loading="lazy"
              />
            </picture>
          </div>
          <div className="description">
            <div className="publication-name">
              <span>{publication.title}</span>
            </div>
          </div>
        </a>
      );
    });
  }

  renderPublicationGroup() {
    const publications = this.state.publications;
    if (publications && Object.keys(publications).length > 0) {
      return Object.keys(publications).map((session) => {
        return (
          <div key={session}>
            <h2>Session {session}</h2>
            <div className="publications">
              {this.renderPublicationsBySession(session)}
            </div>
          </div>
        );
      });
    } else {
      return <Loader />;
    }
  }

  render() {
    return (
      <div>
        <title>{`Publications | ${TITLE}`}</title>
        <div className="publicationPage">
          <div className="container">
            <h1 className="pageHeader">Publications</h1>
            {this.renderPublicationGroup()}
          </div>
        </div>
      </div>
    );
  }
}

export default publicationPage;
