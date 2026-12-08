import { useEffect, useRef, useState } from 'react';

const URL = 'ws://127.0.0.1:8765';
const REPLACED = 4001;

function viewportMessage() {
  return {
    type: 'viewport',
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      screen_x: window.screenX,
      screen_y: window.screenY,
      outer_height: window.outerHeight,
      dpr: window.devicePixelRatio || 1,
    },
  };
}

// One socket for the whole session: gaze, calibration and caregiver notifications.
export function useTracker(onMessage, cameraWanted) {
  const [connected, setConnected] = useState(false);
  const [replaced, setReplaced] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const socketRef = useRef(null);
  const handlerRef = useRef(onMessage);
  handlerRef.current = onMessage;

  const send = (command) => {
    const socket = socketRef.current;
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(command));
    return true;
  };
  const sendViewport = () => send(viewportMessage());

  useEffect(() => {
    let cancelled = false;
    let timer;
    const connect = () => {
      const socket = new WebSocket(URL);
      socketRef.current = socket;
      socket.onopen = () => {
        setConnected(true);
        sendViewport();
      };
      socket.onmessage = (event) => {
        if (cancelled) return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        handlerRef.current(payload);
      };
      socket.onclose = (event) => {
        if (cancelled) return;
        setConnected(false);
        handlerRef.current({ type: 'closed' });
        if (event.code === REPLACED) setReplaced(true);
        else timer = setTimeout(connect, 1500);
      };
    };
    setReplaced(false);
    connect();
    window.addEventListener('resize', sendViewport);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      window.removeEventListener('resize', sendViewport);
      socketRef.current?.close();
    };
  }, [attempt]);

  useEffect(() => {
    if (!connected) return;
    send(cameraWanted ? { type: 'start' } : { type: 'stop' });
  }, [connected, cameraWanted]);

  return { connected, replaced, reconnect: () => setAttempt((value) => value + 1), send, sendViewport };
}
