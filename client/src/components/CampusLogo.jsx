import campusosLogo from '../assets/campusos-logo.svg';
import campusosLogoDark from '../assets/campusos-logo-dark.svg';

export default function CampusLogo({ className, dark = false }) {
  return <img className={className} src={dark ? campusosLogoDark : campusosLogo} alt="CampusOS" />;
}
