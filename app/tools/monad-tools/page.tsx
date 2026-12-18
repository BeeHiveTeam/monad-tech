import { pageMetadata } from '@/lib/pageMetadata';
import { ToolShell } from '../ToolShell';
import Demo from './Demo';
export const metadata = pageMetadata('/tools/monad-tools','Monad Tools interactive demo','Explore a simulated Monad node with synthetic data.');
export default function Page() {
  return <ToolShell><Demo/></ToolShell>;
}
