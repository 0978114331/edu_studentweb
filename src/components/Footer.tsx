import { Link } from 'react-router-dom';
import { Github, Twitter, Facebook, Youtube, Mail, ArrowUpRight } from 'lucide-react';
import footerPicture from '@/assets/images/footer_picture.jpg';
import { useLang } from '@/context/LanguageContext';
import { useSiteContent } from '@/context/SiteContentContext';

const SOCIALS = [
  { icon: Github, href: 'https://github.com/', label: 'GitHub' },
  { icon: Twitter, href: 'https://twitter.com/edu_platform', label: 'Twitter' },
  { icon: Facebook, href: 'https://www.facebook.com/Chvea', label: 'Facebook' },
  { icon: Youtube, href: 'https://www.youtube.com/@khouvchvea', label: 'YouTube' },
  { icon: Mail, href: 'mailto:Khouvchvea123@gmail.com', label: 'Email' },
];

export default function Footer() {
  const { t, lang } = useLang();
  const { get: c } = useSiteContent();

  const footerLinks = [
    {
      title: t('footer.platform'),
      links: [
        { label: t('nav.home'), to: '/' },
        { label: t('nav.courses'), to: '/courses' },
        { label: t('nav.toolAI'), to: '/toolai' },
        { label: t('nav.resources'), to: '/resources' },
      ],
    },
    {
      title: t('footer.account'),
      links: [
        { label: t('nav.signin'), to: '/login' },
        { label: t('nav.signup'), to: '/signup' },
        { label: t('nav.dashboard'), to: '/dashboard' },
        { label: t('nav.pricing'), to: '/pricing' },
      ],
    },
    {
      title: t('footer.company'),
      links: [
        { label: t('nav.home'), to: '/' },
        { label: t('section.creators'), to: '/#creators' },
        { label: t('section.contact'), to: '/#contact' },
      ],
    },
  ];

  return (
    <footer className="relative overflow-hidden mt-16 border-t border-slate-200/80 dark:border-slate-800/80">
      <img
        src={footerPicture}
        alt=""
        aria-hidden="true"
        className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover object-top"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/55 via-white/35 to-white/50 dark:from-slate-950/70 dark:via-slate-950/55 dark:to-slate-950/70 backdrop-blur-[3px]"
      />

      <div className="relative z-10 section pt-12 pb-24 md:pb-10">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-8">
          <div className="col-span-2">
            <Link to="/" className="inline-flex items-center gap-2.5 font-extrabold text-lg">
              <img
                src="/assets/aistudio/c27be6ea-8cd8-4d42-82c5-7d46549d0957_0d84879e.png"
                alt={lang === 'km' ? 'និមិត្តសញ្ញា EDU' : 'EDU Logo'}
                className="w-10 h-10 object-contain shrink-0"
              />
              <span className="bg-gradient-to-r from-brand-600 to-accent-600 bg-clip-text text-transparent">
                EDU
              </span>
            </Link>
            <p className="mt-3 text-sm text-slate-800 dark:text-slate-200 max-w-xs leading-relaxed">
              {c('footer', 'tagline', t('footer.tagline'))}
            </p>
            <div className="flex items-center gap-2 mt-5">
              {SOCIALS.map((s) => (
                <a
                  key={s.label}
                  href={s.href}
                  aria-label={s.label}
                  target={s.href.startsWith('mailto:') ? undefined : '_blank'}
                  rel={s.href.startsWith('mailto:') ? undefined : 'noopener noreferrer'}
                  className="grid place-items-center w-9 h-9 rounded-xl bg-white/80 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 hover:text-brand-600 dark:hover:text-brand-400 hover:border-brand-500/40 transition"
                >
                  <s.icon className="w-4 h-4" />
                </a>
              ))}
            </div>
          </div>

          {footerLinks.map((col) => (
            <div key={col.title} className='md:flex hidden md:flex-col'>
              <h4 className="font-semibold text-sm text-slate-900 dark:text-white mb-3.5">
                {col.title}
              </h4>
              <ul className="space-y-2.5">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <Link
                      to={l.to}
                      className="inline-flex items-center gap-1 text-sm text-slate-800 dark:text-slate-200 hover:text-brand-600 dark:hover:text-brand-400 transition"
                    >
                      <span>{l.label}</span>
                      <ArrowUpRight className="w-3 h-3 opacity-0 -translate-y-0.5 group-hover:opacity-100" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}

        </div>

        <div className="md:flex hidden mt-10 pt-6 border-t border-slate-200/60 dark:border-slate-800/60 flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-800 dark:text-slate-300">
          <p>© {new Date().getFullYear()} EDU. {c('footer', 'rights', t('footer.rights'))}</p>
          <p>{c('footer', 'built', t('footer.built'))}</p>
        </div>

      </div>
    </footer>
  );
}
