import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Camera,
  Check,
  Download,
  FileText,
  GraduationCap,
  Languages,
  Link2,
  Mail,
  MapPin,
  Palette,
  Phone,
  Plus,
  Sparkles,
  Trash2,
  Type,
  UserRound,
  X,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useLang } from '@/context/LanguageContext';
import './CVBuilderPage.css';

type Experience = {
  id: string;
  role: string;
  company: string;
  location: string;
  start: string;
  end: string;
  description: string;
};

type Education = {
  id: string;
  degree: string;
  school: string;
  location: string;
  start: string;
  end: string;
  details: string;
};

type Project = {
  id: string;
  name: string;
  role: string;
  link: string;
  description: string;
};

type CVData = {
  name: string;
  title: string;
  email: string;
  phone: string;
  location: string;
  website: string;
  linkedin: string;
  summary: string;
  skills: string;
  experience: Experience[];
  education: Education[];
  projects: Project[];
};

type Template = 'modern' | 'minimal' | 'classic' | 'creative' | 'executive' | 'sidebar';
type CvFont = 'template' | 'inter' | 'arial' | 'georgia' | 'verdana';

const fontOptions: { id: Exclude<CvFont, 'template'>; css: string }[] = [
  { id: 'inter', css: "'Inter', 'Kantumruy Pro', sans-serif" },
  { id: 'arial', css: "Arial, 'Kantumruy Pro', sans-serif" },
  { id: 'georgia', css: "Georgia, 'Kantumruy Pro', serif" },
  { id: 'verdana', css: "Verdana, 'Kantumruy Pro', sans-serif" },
];

function isCvFont(value: string): value is CvFont {
  return value === 'template' || fontOptions.some((option) => option.id === value);
}

const initialData: CVData = {
  name: 'Sophea Chan',
  title: 'Product Designer',
  email: 'sophea.chan@email.com',
  phone: '+855 12 345 678',
  location: 'Phnom Penh, Cambodia',
  website: 'sopheachan.design',
  linkedin: 'linkedin.com/in/sopheachan',
  summary:
    'Thoughtful product designer with 5+ years of experience creating digital experiences that feel simple, useful, and human. I bring research, strategy, and craft together to help teams solve the right problems.',
  skills: 'Product design, User research, Figma, Prototyping, Design systems, Workshop facilitation',
  experience: [
    {
      id: 'exp-1',
      role: 'Senior Product Designer',
      company: 'Mekong Digital',
      location: 'Phnom Penh, Cambodia',
      start: '2022',
      end: 'Present',
      description:
        'Led product design from discovery to delivery for a mobile banking experience used by 80,000+ customers. Built a shared design system that helped the team ship new features 30% faster.',
    },
    {
      id: 'exp-2',
      role: 'Product Designer',
      company: 'Brightside Studio',
      location: 'Phnom Penh, Cambodia',
      start: '2020',
      end: '2022',
      description:
        'Partnered with product and engineering to redesign the onboarding journey, increasing new-user activation by 24%. Turned customer interviews into clear product opportunities.',
    },
  ],
  education: [
    {
      id: 'edu-1',
      degree: 'B.A. Interaction Design',
      school: 'Royal University of Phnom Penh',
      location: 'Phnom Penh, Cambodia',
      start: '2016',
      end: '2020',
      details: 'Graduated with honors · Design Club mentor',
    },
  ],
  projects: [
    {
      id: 'project-1',
      name: 'Everyday Finance',
      role: 'Personal project',
      link: 'everydayfinance.app',
      description:
        'A friendly budgeting app concept that makes everyday money decisions feel a little less overwhelming.',
    },
  ],
};

const palette = [
  { name: 'Indigo', value: '#4f46e5' },
  { name: 'Ocean', value: '#0e7490' },
  { name: 'Forest', value: '#15803d' },
  { name: 'Rose', value: '#e11d48' },
  { name: 'Amber', value: '#b45309' },
];

const copy = {
  en: {
    back: 'Back to EDU',
    builder: 'CV builder',
    eyebrow: 'YOUR NEXT CHAPTER STARTS HERE',
    heading: 'Make your next move.',
    subheading: 'A thoughtful CV, made unmistakably yours.',
    language: 'ភាសាខ្មែរ',
    download: 'Download PDF',
    basics: 'Personal details',
    personalHint: 'Start with the essentials.',
    photoTitle: 'Profile photo',
    photoHint: 'JPG, PNG, or WebP · up to 5 MB',
    photoAdd: 'Upload photo',
    photoChange: 'Change photo',
    photoStudio: 'Create a 4×6 photo in AI Studio',
    photoRemove: 'Remove',
    photoErrorType: 'Choose a JPG, PNG, or WebP image.',
    photoErrorSize: 'Photo must be 5 MB or smaller.',
    photoErrorRead: 'Could not read this photo. Please try another image.',
    name: 'Full name',
    title: 'Professional title',
    email: 'Email address',
    phone: 'Phone number',
    location: 'Location',
    website: 'Website',
    linkedin: 'LinkedIn',
    summary: 'About you',
    summaryHint: 'A few lines about your experience and what you do best.',
    experience: 'Work experience',
    experienceHint: 'Show the difference your work made.',
    addExperience: 'Add experience',
    role: 'Job title',
    company: 'Company',
    start: 'Start year',
    end: 'End year',
    description: 'What did you accomplish?',
    education: 'Education',
    educationHint: 'Degrees, courses, and what you learned.',
    addEducation: 'Add education',
    degree: 'Degree or qualification',
    school: 'School or institution',
    details: 'Details (optional)',
    skills: 'Skills',
    skillsHint: 'Separate each skill with a comma.',
    skillsPlaceholder: 'e.g. Research, Figma, Leadership',
    projects: 'Selected projects',
    projectsHint: 'Give your best work a place to shine.',
    addProject: 'Add project',
    projectName: 'Project name',
    projectRole: 'Your role',
    projectLink: 'Project link',
    projectDescription: 'A short description',
    template: 'Choose your style',
    typography: 'Font & size',
    font: 'Font family',
    fontTemplate: 'Template default',
    fontSize: 'Text size',
    templates: {
      modern: 'Modern',
      minimal: 'Minimal',
      classic: 'Classic',
      creative: 'Creative',
      executive: 'Executive',
      sidebar: 'Sidebar',
    },
    accent: 'Accent color',
    preview: 'Live preview',
    page: 'A4 · 210 × 297 mm',
    live: 'LIVE',
    profile: 'PROFILE',
    work: 'EXPERIENCE',
    educationHeading: 'EDUCATION',
    skillsHeading: 'SKILLS',
    projectsHeading: 'PROJECTS',
    printTitle: 'Print or save your CV as a PDF',
    zoom: 'Preview',
    remove: 'Remove',
    degreeExample: 'B.A. Interaction Design',
    roleExample: 'Product Designer',
    companyExample: 'Company name',
    locationExample: 'City, Country',
    schoolExample: 'University name',
    detailsExample: 'Honors, activities, or highlights',
    descriptionExample: 'Share your impact, results, and what you learned...',
    helper: 'Your changes appear here instantly.',
  },
  km: {
    back: 'ត្រឡប់ទៅ EDU',
    builder: 'បង្កើត CV',
    eyebrow: 'ចាប់ផ្តើមជំពូកថ្មីរបស់អ្នក',
    heading: 'រៀបចំជំហានបន្ទាប់របស់អ្នក។',
    subheading: 'បង្កើត CV ដែលបង្ហាញពីអត្តសញ្ញាណរបស់អ្នក។',
    language: 'English',
    download: 'ទាញយក PDF',
    basics: 'ព័ត៌មានផ្ទាល់ខ្លួន',
    personalHint: 'ចាប់ផ្តើមជាមួយព័ត៌មានមូលដ្ឋាន។',
    photoTitle: 'រូបថតប្រវត្តិរូប',
    photoHint: 'JPG, PNG ឬ WebP · មិនលើស 5 MB',
    photoAdd: 'បញ្ចូលរូបថត',
    photoChange: 'ប្តូររូបថត',
    photoStudio: 'បង្កើតរូបថត 4×6 នៅ AI Studio',
    photoRemove: 'លុប',
    photoErrorType: 'សូមជ្រើសរើសរូបភាព JPG, PNG ឬ WebP។',
    photoErrorSize: 'រូបថតត្រូវមានទំហំមិនលើស 5 MB។',
    photoErrorRead: 'មិនអាចអានរូបថតនេះបានទេ។ សូមសាកល្បងរូបភាពផ្សេង។',
    name: 'ឈ្មោះពេញ',
    title: 'មុខតំណែងវិជ្ជាជីវៈ',
    email: 'អាសយដ្ឋានអ៊ីមែល',
    phone: 'លេខទូរស័ព្ទ',
    location: 'ទីតាំង',
    website: 'គេហទំព័រ',
    linkedin: 'LinkedIn',
    summary: 'អំពីអ្នក',
    summaryHint: 'សរសេរពីបទពិសោធន៍ និងចំណុចខ្លាំងរបស់អ្នក។',
    experience: 'បទពិសោធន៍ការងារ',
    experienceHint: 'បង្ហាញពីសមិទ្ធផលការងាររបស់អ្នក។',
    addExperience: 'បន្ថែមបទពិសោធន៍',
    role: 'មុខតំណែង',
    company: 'ក្រុមហ៊ុន',
    start: 'ឆ្នាំចាប់ផ្តើម',
    end: 'ឆ្នាំបញ្ចប់',
    description: 'សមិទ្ធផលការងារ',
    education: 'ការសិក្សា',
    educationHint: 'សញ្ញាបត្រ វគ្គសិក្សា និងចំណេះដឹង។',
    addEducation: 'បន្ថែមការសិក្សា',
    degree: 'សញ្ញាបត្រ ឬគុណវុឌ្ឍិ',
    school: 'សាលា ឬស្ថាប័ន',
    details: 'ព័ត៌មានបន្ថែម (ជាជម្រើស)',
    skills: 'ជំនាញ',
    skillsHint: 'បំបែកជំនាញនីមួយៗដោយសញ្ញាក្បៀស។',
    skillsPlaceholder: 'ឧ. ស្រាវជ្រាវ, Figma, ភាពជាអ្នកដឹកនាំ',
    projects: 'ស្នាដៃជ្រើសរើស',
    projectsHint: 'បង្ហាញស្នាដៃដ៏ល្អបំផុតរបស់អ្នក។',
    addProject: 'បន្ថែមគម្រោង',
    projectName: 'ឈ្មោះគម្រោង',
    projectRole: 'តួនាទីរបស់អ្នក',
    projectLink: 'តំណគម្រោង',
    projectDescription: 'ការពិពណ៌នាខ្លី',
    template: 'ជ្រើសរើសរចនាប័ទ្ម',
    typography: 'ពុម្ពអក្សរ និងទំហំ',
    font: 'ពុម្ពអក្សរ',
    fontTemplate: 'តាមរចនាប័ទ្មដើម',
    fontSize: 'ទំហំអក្សរ',
    templates: {
      modern: 'ទំនើប',
      minimal: 'សាមញ្ញ',
      classic: 'បុរាណ',
      creative: 'ច្នៃប្រឌិត',
      executive: 'ប្រតិបត្តិ',
      sidebar: 'ជួរឈរ',
    },
    accent: 'ពណ៌ចម្បង',
    preview: 'មើលជាមុន',
    page: 'A4 · 210 × 297 មម',
    live: 'ផ្ទាល់',
    profile: 'ប្រវត្តិរូប',
    work: 'បទពិសោធន៍',
    educationHeading: 'ការសិក្សា',
    skillsHeading: 'ជំនាញ',
    projectsHeading: 'គម្រោង',
    printTitle: 'បោះពុម្ព ឬរក្សាទុក CV ជា PDF',
    zoom: 'មើលជាមុន',
    remove: 'លុប',
    degreeExample: 'បរិញ្ញាបត្រផ្នែករចនាអន្តរកម្ម',
    roleExample: 'អ្នករចនាផលិតផល',
    companyExample: 'ឈ្មោះក្រុមហ៊ុន',
    locationExample: 'ទីក្រុង ប្រទេស',
    schoolExample: 'ឈ្មោះសាកលវិទ្យាល័យ',
    detailsExample: 'កិត្តិយស សកម្មភាព ឬចំណុចសំខាន់ៗ',
    descriptionExample: 'រៀបរាប់ពីសមិទ្ធផល និងអ្វីដែលអ្នកបានរៀន...',
    helper: 'ការកែប្រែបង្ហាញភ្លាមៗនៅទីនេះ។',
  },
};

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  multiline = false,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  rows?: number;
}) {
  return (
    <label className="cv-field">
      <span>{label}</span>
      {multiline ? (
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          rows={rows}
        />
      ) : (
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
        />
      )}
    </label>
  );
}

function FormSection({
  icon,
  title,
  hint,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="cv-form-section">
      <div className="cv-section-heading">
        <span className="cv-section-icon">{icon}</span>
        <div>
          <h2>{title}</h2>
          <p>{hint}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function ResumeSection({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`resume-section${className ? ` ${className}` : ''}`}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export default function CVBuilderPage() {
  const { lang, toggleLang } = useLang();
  const location = useLocation();
  const navigate = useNavigate();
  const isKm = lang === 'km';
  const t = isKm ? copy.km : copy.en;
  const [data, setData] = useState(initialData);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<'type' | 'size' | 'read' | null>(null);
  const [template, setTemplate] = useState<Template>('modern');
  const [accent, setAccent] = useState(palette[0].value);
  const [font, setFont] = useState<CvFont>('template');
  const [fontSize, setFontSize] = useState(11);
  const [showTypography, setShowTypography] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const previewAreaRef = useRef<HTMLDivElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photoUrl?.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);

  useEffect(() => {
    const state = location.state as { cvPhotoDataUrl?: unknown } | null;
    if (typeof state?.cvPhotoDataUrl !== 'string') return;

    setPhotoUrl(state.cvPhotoDataUrl);
    setPhotoError(null);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    const previewArea = previewAreaRef.current;
    if (!previewArea) return;

    const resizeObserver = new ResizeObserver(([entry]) => {
      setZoom(Math.min(1, Math.max(0.55, (entry.contentRect.width - 48) / 794)));
    });
    resizeObserver.observe(previewArea);
    return () => resizeObserver.disconnect();
  }, []);

  const skills = useMemo(
    () => data.skills.split(',').map((skill) => skill.trim()).filter(Boolean),
    [data.skills],
  );

  function updateField<K extends keyof CVData>(key: K, value: CVData[K]) {
    setData((current) => ({ ...current, [key]: value }));
  }

  function updateEntry<T extends { id: string }>(
    key: 'experience' | 'education' | 'projects',
    id: string,
    field: keyof T,
    value: string,
  ) {
    setData((current) => ({
      ...current,
      [key]: current[key].map((entry) =>
        entry.id === id ? { ...entry, [field]: value } : entry,
      ),
    }));
  }

  function removeEntry(key: 'experience' | 'education' | 'projects', id: string) {
    setData((current) => ({
      ...current,
      [key]: current[key].filter((entry) => entry.id !== id),
    }));
  }

  function resizeExperience<K extends keyof Experience>(
    id: string,
    field: K,
    value: Experience[K],
  ) {
    updateEntry<Experience>('experience', id, field, value);
  }

  function resizeEducation<K extends keyof Education>(
    id: string,
    field: K,
    value: Education[K],
  ) {
    updateEntry<Education>('education', id, field, value);
  }

  function resizeProject<K extends keyof Project>(
    id: string,
    field: K,
    value: Project[K],
  ) {
    updateEntry<Project>('projects', id, field, value);
  }

  function handleAccentInput(event: ChangeEvent<HTMLInputElement>) {
    setAccent(event.target.value);
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError('type');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setPhotoError('size');
      return;
    }

    setPhotoError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoUrl(reader.result);
        return;
      }
      setPhotoError('read');
    };
    reader.onerror = () => setPhotoError('read');
    reader.readAsDataURL(file);
  }

  function handleDownload() {
    setDownloading(true);
    const previousTitle = document.title;
    document.title = `${data.name.trim() || 'CV'} - CV`;
    window.setTimeout(() => {
      window.print();
      document.title = previousTitle;
      setDownloading(false);
    }, 100);
  }

  const previewName = data.name.trim() || (isKm ? 'ឈ្មោះរបស់អ្នក' : 'Your name');
  const previewTitle = data.title.trim() || (isKm ? 'មុខតំណែងវិជ្ជាជីវៈ' : 'Your professional title');
  const selectedFont = fontOptions.find((option) => option.id === font);
  const paperStyle = {
    '--cv-font-scale': fontSize / 11,
    ...(selectedFont ? { '--cv-font-family': selectedFont.css } : {}),
  } as React.CSSProperties;

  return (
    <div className="cv-builder" style={{ '--cv-accent': accent } as React.CSSProperties}>
      <header className="cv-topbar">
        <div className="cv-topbar-left">
          <Link to="/" className="cv-back-link">
            <ArrowLeft size={16} />
            <span>{t.back}</span>
          </Link>
          <span className="cv-topbar-divider" />
          <div className="cv-brand">
            <span className="cv-brand-mark"><FileText size={17} /></span>
            <span>{t.builder}</span>
          </div>
        </div>
        <div className="cv-topbar-right">
          <button type="button" className="cv-language-button" onClick={toggleLang}>
            <Languages size={16} />
            <span>{t.language}</span>
          </button>
          <button
            type="button"
            className="cv-download-button"
            onClick={handleDownload}
            disabled={downloading}
          >
            <Download size={16} />
            <span>{downloading ? t.printTitle : t.download}</span>
          </button>
        </div>
      </header>

      <main className="cv-workspace">
        <aside className="cv-editor-pane">
          <div className="cv-editor-intro">
            <span className="cv-eyebrow">{t.eyebrow}</span>
            <h1>{t.heading}</h1>
            <p>{t.subheading}</p>
          </div>

          <div className="cv-editor-content">
            <FormSection
              icon={<UserRound size={17} />}
              title={t.basics}
              hint={t.personalHint}
            >
              <div className="cv-form-grid">
                <div className="cv-form-grid-full">
                  <input
                    ref={photoInputRef}
                    className="cv-file-input"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoChange}
                  />
                  <div className="cv-photo-field">
                    {photoUrl ? (
                      <img className="cv-photo-thumbnail" src={photoUrl} alt="" />
                    ) : (
                      <span className="cv-photo-placeholder"><Camera size={19} /></span>
                    )}
                    <div className="cv-photo-copy">
                      <strong>{t.photoTitle}</strong>
                      <span>{t.photoHint}</span>
                    </div>
                    <div className="cv-photo-actions">
                      <button type="button" onClick={() => photoInputRef.current?.click()}>
                        {photoUrl ? t.photoChange : t.photoAdd}
                      </button>
                      {photoUrl && (
                        <button
                          type="button"
                          className="cv-photo-remove"
                          aria-label={t.photoRemove}
                          onClick={() => {
                            setPhotoUrl(null);
                            setPhotoError(null);
                          }}
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                  <Link
                    className="cv-photo-studio-link"
                    to="/photo-studio"
                    state={{ returnToCv: true, sourcePhoto: photoUrl }}
                  >
                    <Sparkles size={14} />
                    {t.photoStudio}
                  </Link>
                  {photoError && (
                    <p className="cv-photo-error" role="alert">
                      {photoError === 'type'
                        ? t.photoErrorType
                        : photoError === 'size'
                          ? t.photoErrorSize
                          : t.photoErrorRead}
                    </p>
                  )}
                </div>
                <Field label={t.name} value={data.name} onChange={(value) => updateField('name', value)} />
                <Field label={t.title} value={data.title} onChange={(value) => updateField('title', value)} />
                <Field label={t.email} value={data.email} onChange={(value) => updateField('email', value)} />
                <Field label={t.phone} value={data.phone} onChange={(value) => updateField('phone', value)} />
                <Field label={t.location} value={data.location} onChange={(value) => updateField('location', value)} />
                <Field label={t.website} value={data.website} onChange={(value) => updateField('website', value)} />
                <Field label={t.linkedin} value={data.linkedin} onChange={(value) => updateField('linkedin', value)} />
                <div className="cv-form-grid-full">
                  <Field
                    label={t.summary}
                    value={data.summary}
                    onChange={(value) => updateField('summary', value)}
                    placeholder={t.summaryHint}
                    multiline
                    rows={4}
                  />
                </div>
              </div>
            </FormSection>

            <FormSection
              icon={<Briefcase size={17} />}
              title={t.experience}
              hint={t.experienceHint}
            >
              <div className="cv-entry-list">
                {data.experience.map((entry, index) => (
                  <div className="cv-entry-card" key={entry.id}>
                    <div className="cv-entry-card-top">
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <button
                        type="button"
                        aria-label={t.remove}
                        className="cv-icon-button"
                        onClick={() => removeEntry('experience', entry.id)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <div className="cv-form-grid">
                      <Field label={t.role} value={entry.role} onChange={(value) => resizeExperience(entry.id, 'role', value)} placeholder={t.roleExample} />
                      <Field label={t.company} value={entry.company} onChange={(value) => resizeExperience(entry.id, 'company', value)} placeholder={t.companyExample} />
                      <Field label={t.location} value={entry.location} onChange={(value) => resizeExperience(entry.id, 'location', value)} placeholder={t.locationExample} />
                      <div className="cv-inline-fields">
                        <Field label={t.start} value={entry.start} onChange={(value) => resizeExperience(entry.id, 'start', value)} />
                        <Field label={t.end} value={entry.end} onChange={(value) => resizeExperience(entry.id, 'end', value)} />
                      </div>
                      <div className="cv-form-grid-full">
                        <Field label={t.description} value={entry.description} onChange={(value) => resizeExperience(entry.id, 'description', value)} placeholder={t.descriptionExample} multiline rows={3} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="cv-add-button"
                onClick={() => setData((current) => ({
                  ...current,
                  experience: [...current.experience, {
                    id: createId(), role: '', company: '', location: '', start: '', end: '', description: '',
                  }],
                }))}
              >
                <Plus size={16} /> {t.addExperience}
              </button>
            </FormSection>

            <FormSection
              icon={<GraduationCap size={17} />}
              title={t.education}
              hint={t.educationHint}
            >
              <div className="cv-entry-list">
                {data.education.map((entry, index) => (
                  <div className="cv-entry-card" key={entry.id}>
                    <div className="cv-entry-card-top">
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <button type="button" aria-label={t.remove} className="cv-icon-button" onClick={() => removeEntry('education', entry.id)}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <div className="cv-form-grid">
                      <Field label={t.degree} value={entry.degree} onChange={(value) => resizeEducation(entry.id, 'degree', value)} placeholder={t.degreeExample} />
                      <Field label={t.school} value={entry.school} onChange={(value) => resizeEducation(entry.id, 'school', value)} placeholder={t.schoolExample} />
                      <Field label={t.location} value={entry.location} onChange={(value) => resizeEducation(entry.id, 'location', value)} placeholder={t.locationExample} />
                      <div className="cv-inline-fields">
                        <Field label={t.start} value={entry.start} onChange={(value) => resizeEducation(entry.id, 'start', value)} />
                        <Field label={t.end} value={entry.end} onChange={(value) => resizeEducation(entry.id, 'end', value)} />
                      </div>
                      <div className="cv-form-grid-full">
                        <Field label={t.details} value={entry.details} onChange={(value) => resizeEducation(entry.id, 'details', value)} placeholder={t.detailsExample} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" className="cv-add-button" onClick={() => setData((current) => ({
                ...current,
                education: [...current.education, {
                  id: createId(), degree: '', school: '', location: '', start: '', end: '', details: '',
                }],
              }))}>
                <Plus size={16} /> {t.addEducation}
              </button>
            </FormSection>

            <FormSection
              icon={<Sparkles size={17} />}
              title={t.skills}
              hint={t.skillsHint}
            >
              <Field
                label={t.skills}
                value={data.skills}
                onChange={(value) => updateField('skills', value)}
                placeholder={t.skillsPlaceholder}
                multiline
                rows={3}
              />
            </FormSection>

            <FormSection
              icon={<Link2 size={17} />}
              title={t.projects}
              hint={t.projectsHint}
            >
              <div className="cv-entry-list">
                {data.projects.map((entry, index) => (
                  <div className="cv-entry-card" key={entry.id}>
                    <div className="cv-entry-card-top">
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <button type="button" aria-label={t.remove} className="cv-icon-button" onClick={() => removeEntry('projects', entry.id)}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <div className="cv-form-grid">
                      <Field label={t.projectName} value={entry.name} onChange={(value) => resizeProject(entry.id, 'name', value)} />
                      <Field label={t.projectRole} value={entry.role} onChange={(value) => resizeProject(entry.id, 'role', value)} />
                      <div className="cv-form-grid-full">
                        <Field label={t.projectLink} value={entry.link} onChange={(value) => resizeProject(entry.id, 'link', value)} />
                      </div>
                      <div className="cv-form-grid-full">
                        <Field label={t.projectDescription} value={entry.description} onChange={(value) => resizeProject(entry.id, 'description', value)} placeholder={t.descriptionExample} multiline rows={3} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" className="cv-add-button" onClick={() => setData((current) => ({
                ...current,
                projects: [...current.projects, { id: createId(), name: '', role: '', link: '', description: '' }],
              }))}>
                <Plus size={16} /> {t.addProject}
              </button>
            </FormSection>
          </div>
        </aside>

        <section className="cv-preview-pane">
          <div className="cv-preview-toolbar">
            <div className="cv-preview-title">
              <span className="cv-live-dot" />
              <strong>{t.preview}</strong>
              <span className="cv-page-badge">{t.page}</span>
            </div>
            <div className="cv-preview-tools">
              <div className="cv-template-picker" role="group" aria-label={t.template}>
                {(Object.keys(t.templates) as Template[]).map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={template === item ? 'is-selected' : ''}
                    aria-pressed={template === item}
                    onClick={() => setTemplate(item)}
                  >
                    <span className={`cv-template-thumbnail cv-thumbnail-${item}`} aria-hidden="true">
                      <span className="cv-template-thumbnail-heading" />
                      <span className="cv-template-thumbnail-lines">
                        <i />
                        <i />
                        <i />
                      </span>
                    </span>
                    {t.templates[item]}
                  </button>
                ))}
              </div>
              <span className="cv-toolbar-divider" />
              <div className="cv-accent-picker" aria-label={t.accent}>
                <Palette size={15} />
                {palette.map((color) => (
                  <button
                    type="button"
                    key={color.value}
                    aria-label={color.name}
                    aria-pressed={accent === color.value}
                    className="cv-color-swatch"
                    style={{ backgroundColor: color.value }}
                    onClick={() => setAccent(color.value)}
                  >
                    {accent === color.value && <Check size={12} />}
                  </button>
                ))}
                <label className="cv-custom-color" title={t.accent}>
                  <input type="color" value={accent} onChange={handleAccentInput} aria-label={t.accent} />
                  <span style={{ backgroundColor: accent }} />
                </label>
              </div>
              <span className="cv-toolbar-divider" />
              <div className="cv-typography-control">
                <button
                  type="button"
                  className="cv-typography-toggle"
                  aria-expanded={showTypography}
                  aria-controls="cv-typography-panel"
                  onClick={() => setShowTypography((current) => !current)}
                >
                  <Type size={15} />
                  <span>{t.typography}</span>
                </button>
                {showTypography && (
                  <div className="cv-typography-panel" id="cv-typography-panel">
                    <label className="cv-typography-field">
                      <span>{t.font}</span>
                      <select
                        value={font}
                        onChange={(event) => {
                          if (isCvFont(event.target.value)) setFont(event.target.value);
                        }}
                      >
                        <option value="template">{t.fontTemplate}</option>
                        {fontOptions.map((option) => (
                          <option value={option.id} key={option.id}>
                            {option.id[0].toUpperCase() + option.id.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="cv-typography-field">
                      <span className="cv-font-size-label">
                        {t.fontSize}
                        <output>{fontSize} px</output>
                      </span>
                      <input
                        type="range"
                        min="9"
                        max="13"
                        step="1"
                        value={fontSize}
                        onChange={(event) => setFontSize(Number(event.target.value))}
                        aria-label={t.fontSize}
                      />
                      <span className="cv-font-size-range" aria-hidden="true">
                        <span>9 px</span>
                        <span>13 px</span>
                      </span>
                    </label>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="cv-preview-scroll" ref={previewAreaRef}>
            <div className="cv-preview-stage">
              <div
                className="cv-paper-wrap"
                style={{ transform: `scale(${zoom})` }}
              >
                <article
                  className={`cv-paper cv-template-${template}`}
                  lang={isKm ? 'km' : 'en'}
                  style={paperStyle}
                >
                  {template === 'sidebar' ? (
                    <header className={`resume-header resume-header-sidebar${photoUrl ? ' has-photo' : ''}`}>
                      {photoUrl && (
                        <img className="resume-photo resume-photo-sidebar" src={photoUrl} alt={previewName} />
                      )}
                      <h1>{previewName}</h1>
                      <p className="resume-role">{previewTitle}</p>
                      <div className="resume-contact-grid">
                        {data.email && <span><Mail size={12} />{data.email}</span>}
                        {data.phone && <span><Phone size={12} />{data.phone}</span>}
                        {data.location && <span><MapPin size={12} />{data.location}</span>}
                        {data.website && <span><Link2 size={12} />{data.website}</span>}
                        {data.linkedin && <span><Link2 size={12} />{data.linkedin}</span>}
                      </div>
                    </header>
                  ) : template === 'modern' || template === 'creative' ? (
                    <header className={`resume-header resume-header-${template}`}>
                      <span className="resume-header-label">
                        {template === 'modern'
                          ? (isKm ? 'ប្រវត្តិរូបសង្ខេប' : 'CURRICULUM VITAE')
                          : t.templates.creative.toUpperCase()}
                      </span>
                      <h1>{previewName}</h1>
                      <p className="resume-role">{previewTitle}</p>
                      <div className="resume-contact-grid">
                        {data.email && <span><Mail size={12} />{data.email}</span>}
                        {data.phone && <span><Phone size={12} />{data.phone}</span>}
                        {data.location && <span><MapPin size={12} />{data.location}</span>}
                        {data.website && <span><Link2 size={12} />{data.website}</span>}
                        {data.linkedin && <span><Link2 size={12} />{data.linkedin}</span>}
                      </div>
                      {photoUrl && <img className={`resume-photo resume-photo-${template}`} src={photoUrl} alt={previewName} />}
                    </header>
                  ) : (
                    <header className={`resume-header resume-header-${template}`}>
                      <h1>{previewName}</h1>
                      <p className="resume-role">{previewTitle}</p>
                      <div className="resume-contact-grid">
                        {[data.email, data.phone, data.location, data.website, data.linkedin].filter(Boolean).map((item, index) => (
                          <span key={`${index}-${item}`}>{item}</span>
                        ))}
                      </div>
                      {photoUrl && <img className={`resume-photo resume-photo-${template}`} src={photoUrl} alt={previewName} />}
                    </header>
                  )}

                  <div className="resume-content">
                    {data.summary && (
                      <ResumeSection title={t.profile} className="resume-section-profile">
                        <p className="resume-summary">{data.summary}</p>
                      </ResumeSection>
                    )}

                    {data.experience.length > 0 && (
                      <ResumeSection title={t.work} className="resume-section-work">
                        <div className="resume-entry-list">
                          {data.experience.map((entry) => (
                            <div className="resume-entry" key={entry.id}>
                              <div className="resume-entry-main">
                                <h3>{entry.role || (isKm ? 'មុខតំណែង' : 'Job title')}</h3>
                                <p className="resume-entry-subtitle">
                                  {[entry.company, entry.location].filter(Boolean).join(' · ')}
                                </p>
                                {entry.description && <p className="resume-entry-description">{entry.description}</p>}
                              </div>
                              {(entry.start || entry.end) && (
                                <span className="resume-entry-date">
                                  {entry.start}{entry.start && entry.end ? ' — ' : ''}{entry.end}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </ResumeSection>
                    )}

                    {data.education.length > 0 && (
                      <ResumeSection title={t.educationHeading} className="resume-section-education">
                        <div className="resume-entry-list">
                          {data.education.map((entry) => (
                            <div className="resume-entry" key={entry.id}>
                              <div className="resume-entry-main">
                                <h3>{entry.degree || (isKm ? 'សញ្ញាបត្រ' : 'Degree or qualification')}</h3>
                                <p className="resume-entry-subtitle">
                                  {[entry.school, entry.location].filter(Boolean).join(' · ')}
                                </p>
                                {entry.details && <p className="resume-entry-description">{entry.details}</p>}
                              </div>
                              {(entry.start || entry.end) && (
                                <span className="resume-entry-date">
                                  {entry.start}{entry.start && entry.end ? ' — ' : ''}{entry.end}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      </ResumeSection>
                    )}

                    {skills.length > 0 && (
                      <ResumeSection
                        title={t.skillsHeading}
                        className={`resume-section-skills${template === 'sidebar' ? ' resume-section-sidebar-skills' : ''}`}
                      >
                        <div className="resume-skills">
                          {skills.map((skill) => (
                            <span className="resume-skill" key={skill}>{skill}</span>
                          ))}
                        </div>
                      </ResumeSection>
                    )}

                    {data.projects.length > 0 && (
                      <ResumeSection title={t.projectsHeading} className="resume-section-projects">
                        <div className="resume-entry-list">
                          {data.projects.map((entry) => (
                            <div className="resume-entry resume-project" key={entry.id}>
                              <div className="resume-entry-main">
                                <h3>{entry.name || (isKm ? 'ឈ្មោះគម្រោង' : 'Project name')}</h3>
                                {(entry.role || entry.link) && (
                                  <p className="resume-entry-subtitle">
                                    {[entry.role, entry.link].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                                {entry.description && <p className="resume-entry-description">{entry.description}</p>}
                              </div>
                            </div>
                          ))}
                        </div>
                      </ResumeSection>
                    )}
                  </div>
                  <footer className="resume-footer">
                    <span>{previewName}</span>
                    <span>{isKm ? 'CV · ប្រវត្តិរូបសង្ខេប' : 'CV · CURRICULUM VITAE'}</span>
                  </footer>
                </article>
              </div>
              <div className="cv-zoom-control">
                <span>{t.zoom}</span>
                <button type="button" onClick={() => setZoom((current) => Math.max(0.55, +(current - 0.05).toFixed(2)))} aria-label={isKm ? 'បង្រួម' : 'Zoom out'}>−</button>
                <span>{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => setZoom((current) => Math.min(1, +(current + 0.05).toFixed(2)))} aria-label={isKm ? 'ពង្រីក' : 'Zoom in'}>+</button>
              </div>
            </div>
          </div>
          <div className="cv-preview-footer">
            <span><Sparkles size={14} />{t.helper}</span>
            <span>{t.live}</span>
          </div>
        </section>
      </main>
    </div>
  );
}
