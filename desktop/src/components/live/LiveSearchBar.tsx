import React, { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { Button, ChoiceCards } from '../ui';
import { LIVE_SCOPES, livePlaceholder, setLiveSearch } from './liveSearch';
import { useLiveSearch } from './useLiveSearch';

/** The box at the top of the window while the Live screen is open: it narrows the lists as you type. */
export const LiveSearchBar: React.FC = () => {
  const { text, scope } = useLiveSearch();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focus = () => {
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('cs3:focus-navbar-search', focus);
    return () => window.removeEventListener('cs3:focus-navbar-search', focus);
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape' && text) {
      event.preventDefault();
      setLiveSearch({ text: '' });
    } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      window.dispatchEvent(new Event('cs3:focus-live-list'));
    }
  };

  return (
    <div className="search-bar" role="search">
      <Search size={18} className="search-icon" aria-hidden />
      <input
        ref={input}
        type="text"
        className="search-input"
        placeholder={livePlaceholder(scope)}
        aria-label={livePlaceholder(scope)}
        value={text}
        onChange={(event) => setLiveSearch({ text: event.target.value })}
        onKeyDown={onKeyDown}
      />
      {text && (
        <Button
          variant="ambient"
          iconOnly
          icon={X}
          className="search-bar__clear"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setLiveSearch({ text: '' });
            input.current?.focus();
          }}
          title="Clear search (Esc)"
          aria-label="Clear search"
        />
      )}
    </div>
  );
};

/** In place of the film sources, which this search does not ask. */
export const LiveScopeChoice: React.FC = () => {
  const { scope } = useLiveSearch();
  return <ChoiceCards compact label="Show and search" value={scope} options={LIVE_SCOPES} onChange={(next) => setLiveSearch({ scope: next })} />;
};
