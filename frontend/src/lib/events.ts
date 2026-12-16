import { useEffect, useRef } from "react";
import { EventsOn } from "../../wailsjs/runtime/runtime";

/** Assina um evento do backend enquanto o componente estiver montado. */
export function useEvent<T = any>(name: string, handler: (data: T) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => EventsOn(name, (data: T) => ref.current(data)), [name]);
}
