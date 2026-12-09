import { clinic } from "./landing/content";
import { Brand } from "./landing/Brand";
import { Hero } from "./landing/Hero";
import { Trust } from "./landing/Trust";
import { Specialties } from "./landing/Specialties";
import { Steps } from "./landing/Steps";
import { Doctors } from "./landing/Doctors";
import { Security } from "./landing/Security";
import { Faq } from "./landing/Faq";
import { Cta } from "./landing/Cta";
import { Footer } from "./landing/Footer";
import "./landing/landing.css";
import "./landing/landing-sections.css";
import "./landing/landing-extra.css";

export function LandingPage() {
  return (
    <div className="landing">
      <header className="landing-head">
        <div className="wrap">
          <a className="landing-brand" href="/">
            <Brand />
          </a>
          <nav className="landing-nav" aria-label="Разделы страницы">
            <a href="#specialties">Специальности</a>
            <a href="#doctors">Врачи</a>
            <a href="#how">Как записаться</a>
            <a href="#faq">Вопросы</a>
          </nav>
          <a className="landing-phone" href={clinic.tel}>
            {clinic.phone}
          </a>
        </div>
      </header>

      <main>
        <Hero />
        <Trust />
        <Specialties />
        <Steps />
        <Doctors />
        <Security />
        <Faq />
        <Cta />
      </main>

      <Footer />
    </div>
  );
}
