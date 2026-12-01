import React, { useState, useEffect } from 'react';

const LINES = [
  'Create something extraordinary.',
  'A new way to work together.',
  'Your ideas, all in one place.',
  'Where creativity meets code.',
  'Build better, together.'
];

export function Typewriter() {
  const [text, setText] = useState('');
  const [lineIndex, setLineIndex] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    const currentLine = LINES[lineIndex];
    let timeout;

    if (!isDeleting) {
      if (text.length < currentLine.length) {
        timeout = setTimeout(() => {
          setText(currentLine.slice(0, text.length + 1));
        }, 55);
      } else {
        timeout = setTimeout(() => {
          setIsDeleting(true);
        }, 1800);
      }
    } else {
      if (text.length > 0) {
        timeout = setTimeout(() => {
          setText(currentLine.slice(0, text.length - 1));
        }, 25);
      } else {
        setIsDeleting(false);
        setLineIndex(prev => (prev + 1) % LINES.length);
        timeout = setTimeout(() => {}, 400);
      }
    }

    return () => clearTimeout(timeout);
  }, [text, isDeleting, lineIndex]);

  return <span className="typed-text">{text}<span className="typed-cursor">|</span></span>;
}
