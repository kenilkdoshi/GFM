import { useCallback, useEffect, useRef, useState } from 'react';

import type { AnimatedExport } from './mosaic/exportPipeline';
import type { CapturedPhoto, MosaicPlan } from './mosaic/types';
import LandingScreen from './screens/LandingScreen';
import DetailsScreen from './screens/DetailsScreen';
import CaptureScreen from './screens/CaptureScreen';
import ConfirmScreen from './screens/ConfirmScreen';
import BuildScreen from './screens/BuildScreen';
import ResultScreen from './screens/ResultScreen';
import { captureAttribution, type Attribution } from './lib/query';

/**
 * Six screens, one linear path, no dead ends — a state machine instead of a
 * router. There are no URLs to design and no deep links to honour; every
 * screen after LANDING carries exactly the payload the next one needs.
 */
type Route =
  | { name: 'landing' }
  | { name: 'details' }
  | { name: 'capture' }
  | { name: 'confirm'; photo: CapturedPhoto }
  | { name: 'build'; photo: CapturedPhoto }
  | {
      name: 'result';
      photo: CapturedPhoto;
      plan: MosaicPlan;
      jpegBlob: Blob;
      previewUrl: string;
      animated: AnimatedExport | null;
    };

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'landing' });
  const [attribution, setAttribution] = useState<Attribution>({ event: '', booth: '' });
  const revokeQueue = useRef<string[]>([]);

  useEffect(() => {
    setAttribution(captureAttribution());
  }, []);

  const trackUrl = useCallback((url: string) => {
    revokeQueue.current.push(url);
    return url;
  }, []);

  /** The privacy promise: the photo never leaves the device, so nothing about it should outlive the session on screen. */
  const wipePhotoState = useCallback(() => {
    for (const url of revokeQueue.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Already revoked or never a blob: URL — fine either way.
      }
    }
    revokeQueue.current = [];
  }, []);

  const goLanding = useCallback(() => {
    wipePhotoState();
    setRoute({ name: 'landing' });
  }, [wipePhotoState]);

  const onStart = useCallback(() => setRoute({ name: 'details' }), []);
  const onDetailsDone = useCallback(() => setRoute({ name: 'capture' }), []);
  const onCaptured = useCallback(
    (photo: CapturedPhoto) => {
      trackUrl(photo.uri);
      setRoute({ name: 'confirm', photo });
    },
    [trackUrl]
  );
  const onRetake = useCallback(() => setRoute({ name: 'capture' }), []);
  const onUseThis = useCallback((photo: CapturedPhoto) => setRoute({ name: 'build', photo }), []);
  const onBuilt = useCallback(
    (photo: CapturedPhoto, plan: MosaicPlan, jpegBlob: Blob, previewUrl: string, animated: AnimatedExport | null) => {
      trackUrl(previewUrl);
      setRoute({ name: 'result', photo, plan, jpegBlob, previewUrl, animated });
    },
    [trackUrl]
  );

  return (
    <div className="screen">
      {route.name === 'landing' && <LandingScreen onStart={onStart} />}

      {route.name === 'details' && <DetailsScreen attribution={attribution} onDone={onDetailsDone} />}

      {route.name === 'capture' && <CaptureScreen onCaptured={onCaptured} />}

      {route.name === 'confirm' && (
        <ConfirmScreen photo={route.photo} onRetake={onRetake} onUseThis={() => onUseThis(route.photo)} />
      )}

      {route.name === 'build' && <BuildScreen photo={route.photo} onDone={onBuilt} />}

      {route.name === 'result' && (
        <ResultScreen
          plan={route.plan}
          previewUrl={route.previewUrl}
          jpegBlob={route.jpegBlob}
          animated={route.animated}
          onStartOver={goLanding}
        />
      )}
    </div>
  );
}
