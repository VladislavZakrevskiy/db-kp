import { Button, Link } from "@gravity-ui/uikit";

import { Access } from "./landing/Access";
import { Brand } from "./landing/Brand";
import { Contact } from "./landing/Contact";
import { Cta } from "./landing/Cta";
import { clinic } from "./landing/content";
import { Faq } from "./landing/Faq";
import { Footer } from "./landing/Footer";
import { Hero } from "./landing/Hero";
import { Route } from "./landing/Route";
import { Specialties } from "./landing/Specialties";
import { Team } from "./landing/Team";
import { Visit } from "./landing/Visit";
import "./landing/landing.css";

export function LandingPage() {
  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        К содержимому
      </a>
      <header className="landing-head">
        <div className="landing-wrap landing-head-grid">
          <a className="landing-brand" href="/">
            <Brand />
          </a>
          <nav className="landing-nav" aria-label="Разделы страницы">
            <Link href="#specialties">Специальности</Link>
            <Link href="#how">Как записаться</Link>
            <Link href="#doctors">Кто вас встретит</Link>
            <Link href="#faq">Вопросы</Link>
          </nav>
          <div className="landing-head-call">
            <Link href={clinic.tel}>{clinic.phone}</Link>
            <span>{clinic.hours}</span>
          </div>
        </div>
      </header>

      <main id="main">
        <Hero />
        <Route />
        <Specialties />
        <Team />
        <Visit />
        <Access />
        <Faq />
        <Contact />
        <Cta />
      </main>

      <Footer />

      <div className="landing-callbar">
        <Button view="action" size="l" href={clinic.tel} width="max">
          Позвонить {clinic.phone}
        </Button>
      </div>
    </div>
  );
}
