// Communication (Practice OS 07): client messages on every channel and team chat. Queries have their own screen.
import { Navigate, useSearchParams } from 'react-router-dom'
import { useSession } from '../../store/hooks.js'
import { PageHeader } from '../../components/ui.jsx'
import { can } from '../../domain/rbac.js'
import Messages from './Messages.jsx'

export default function Comms() {
  const [sp] = useSearchParams(); const { user } = useSession()
  const staff = can(user, 'comms.view')
  // older notifications link to a Client queries tab here; ?tab=team links open Messages
  if (staff && sp.get('tab') === 'queries') return <Navigate replace to={sp.get('q') ? `/comms?c=query:${sp.get('q')}` : '/queries'} />
  return (
    <>
      <PageHeader title="Communication" subtitle={staff ? 'Client messages and team chat in one place, with a reply time for each client message.' : 'Team chat.'} />
      <Messages />
    </>
  )
}
