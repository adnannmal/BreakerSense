import { createContext, useContext } from 'react';
export const ResourcesContext = createContext(null);
export function useResources() {
  const value = useContext(ResourcesContext);
  if (!value) throw new Error('Resource provider is missing');
  return value;
}
