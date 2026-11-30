import { useNavigate } from 'react-router';
import { ButtonLink, type ButtonLinkProps } from '../../components/Button';

/* A real link (right-click, «open in new tab» and the address in the status bar all work) that moves inside the app without reloading
   the page on a plain left click. */
export default function RouterButtonLink({ href, onClick, ...rest }: ButtonLinkProps & { href: string }) {
  const navigate = useNavigate();
  return (
    <ButtonLink
      {...rest}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(href);
      }}
    />
  );
}
