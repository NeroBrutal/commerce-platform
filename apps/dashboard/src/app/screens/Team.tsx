import {
  api,
  Badge,
  Button,
  Choices,
  Dialog,
  Field,
  Form,
  Page,
  Panel,
  Ready,
  Select,
  useApi,
  useDashboard,
  type Text,
} from '@commerce/ui';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { usePreferences } from '../preferences.js';
import { builtInRoles } from '../text.js';

interface Member {
  userId: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
}
interface Role {
  id: string;
  name: string;
  permissions: string[];
  builtIn: boolean;
}
interface Permission {
  id: string;
  label: Text;
}

const text = {
  team: { en: 'Team', ar: 'الفريق' },
  people: { en: 'People', ar: 'الأشخاص' },
  roles: { en: 'Roles', ar: 'الأدوار' },
  addPerson: { en: 'Add person', ar: 'إضافة شخص' },
  addRole: { en: 'Add role', ar: 'إضافة دور' },
  name: { en: 'Name', ar: 'الاسم' },
  email: { en: 'Email', ar: 'البريد الإلكتروني' },
  role: { en: 'Role', ar: 'الدور' },
  roleNote: {
    en: 'You can only give a role that allows no more than your own.',
    ar: 'يمكنك منح دور لا تتجاوز صلاحياته صلاحياتك فقط.',
  },
  add: { en: 'Add', ar: 'إضافة' },
  save: { en: 'Save', ar: 'حفظ' },
  saved: { en: 'Saved', ar: 'تم الحفظ' },
  edit: { en: 'Change', ar: 'تعديل' },
  remove: { en: 'Remove', ar: 'إزالة' },
  removeNote: {
    en: 'loses access to this store at once. Their past activity stays.',
    ar: 'يفقد الوصول إلى هذا المتجر فوراً، ويبقى سجل نشاطه.',
  },
  removeRoleNote: { en: 'This role is deleted. It must not be in use.', ar: 'سيُحذف هذا الدور، ويجب ألا يكون مستخدماً.' },
  removed: { en: 'Removed', ar: 'تمت الإزالة' },
  password: { en: 'First password', ar: 'كلمة المرور الأولى' },
  passwordNote: {
    en: 'Give it to them in a safe way. It is shown only now, and they choose their own when they first sign in.',
    ar: 'سلّمها بطريقة آمنة. تظهر الآن فقط، وسيختار الشخص كلمته الخاصة عند أول دخول.',
  },
  hasAccount: {
    en: 'Added. They already have an account and sign in as usual.',
    ar: 'تمت الإضافة. لديه حساب بالفعل ويسجّل الدخول كالمعتاد.',
  },
  done: { en: 'Done', ar: 'تم' },
  allows: { en: 'This role can', ar: 'هذا الدور يتيح' },
  everything: { en: 'Everything, including what new apps add', ar: 'كل شيء، بما فيه ما تضيفه التطبيقات الجديدة' },
  permissions: { en: 'permissions', ar: 'صلاحيات' },
  builtIn: { en: 'Built in', ar: 'أساسي' },
} satisfies Record<string, Text>;

type Open =
  | { kind: 'add-person' }
  | { kind: 'person'; member: Member }
  | { kind: 'role'; role: Role | null }
  | { kind: 'remove-person'; member: Member }
  | { kind: 'remove-role'; role: Role };

function useRoleName() {
  const { say } = useDashboard();
  return (name: string) => (builtInRoles[name] ? say(builtInRoles[name]) : name);
}

export function Team() {
  const { say, at, can, number, notify, go, query } = useDashboard();
  const roleName = useRoleName();
  const { me } = usePreferences();
  const members = useApi<Member[]>(at('/members'));
  const roles = useApi<Role[]>(at('/roles'));
  const permissions = useApi<Permission[]>(at('/permissions'));
  const [open, setOpen] = useState<Open>();
  const tab = query.get('show') === 'roles' ? 'roles' : 'people';
  const edits = can('team.edit');
  const close = () => setOpen(undefined);
  const changed = (message: Text) => {
    close();
    members.reload();
    roles.reload();
    notify(say(message));
  };

  return (
    <Page
      title={say(text.team)}
      actions={
        edits ? (
          <Button
            look="main"
            onClick={() => setOpen(tab === 'people' ? { kind: 'add-person' } : { kind: 'role', role: null })}
          >
            <Plus aria-hidden size={16} />
            {say(tab === 'people' ? text.addPerson : text.addRole)}
          </Button>
        ) : undefined
      }
    >
      <Panel>
        <div className="toolbar">
          <Choices
            label={say(text.team)}
            value={tab}
            onChange={(value) => go(value === 'roles' ? '/team?show=roles' : '/team', { replace: true })}
            options={[
              { value: 'people', label: say(text.people) },
              { value: 'roles', label: say(text.roles) },
            ]}
          />
        </div>
        {tab === 'people' ? (
          <Ready from={members}>
            {(list) => (
              <ul className="rows">
                {list.map((member) => (
                  <li key={member.userId}>
                    <div>
                      <strong>{member.name}</strong>
                      <p className="soft">
                        <bdi dir="ltr">{member.email}</bdi>
                      </p>
                    </div>
                    <Badge>{roleName(member.roleName)}</Badge>
                    {/* Your own access is someone else's to change. */}
                    {edits && member.email !== me.email ? (
                      <div className="rows-actions">
                        <Button look="quiet" onClick={() => setOpen({ kind: 'person', member })}>
                          {say(text.edit)}
                        </Button>
                        <Button look="quiet" onClick={() => setOpen({ kind: 'remove-person', member })}>
                          {say(text.remove)}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Ready>
        ) : (
          <Ready from={roles}>
            {(list) => (
              <ul className="rows">
                {list.map((role) => (
                  <li key={role.id}>
                    <div>
                      <strong>{role.builtIn ? roleName(role.name) : role.name}</strong>
                      <p className="soft">
                        {role.permissions.includes('*')
                          ? say(text.everything)
                          : `${number(role.permissions.length)} ${say(text.permissions)}`}
                      </p>
                    </div>
                    {role.builtIn ? <Badge>{say(text.builtIn)}</Badge> : null}
                    {edits && !role.builtIn ? (
                      <div className="rows-actions">
                        <Button look="quiet" onClick={() => setOpen({ kind: 'role', role })}>
                          {say(text.edit)}
                        </Button>
                        <Button look="quiet" onClick={() => setOpen({ kind: 'remove-role', role })}>
                          {say(text.remove)}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Ready>
        )}
      </Panel>

      {open?.kind === 'add-person' ? (
        <AddPerson roles={roles.data ?? []} onClose={close} onAdded={members.reload} />
      ) : null}
      {open?.kind === 'person' ? (
        <ChangePerson
          member={open.member}
          roles={roles.data ?? []}
          onClose={close}
          onSaved={() => changed(text.saved)}
        />
      ) : null}
      {open?.kind === 'role' ? (
        <RoleForm
          role={open.role}
          permissions={permissions.data ?? []}
          onClose={close}
          onSaved={() => changed(text.saved)}
        />
      ) : null}
      {open?.kind === 'remove-person' ? (
        <Remove
          title={`${say(text.remove)}: ${open.member.name}`}
          note={`${open.member.name} ${say(text.removeNote)}`}
          path={`/members/${open.member.userId}`}
          onClose={close}
          onDone={() => changed(text.removed)}
        />
      ) : null}
      {open?.kind === 'remove-role' ? (
        <Remove
          title={`${say(text.remove)}: ${open.role.name}`}
          note={say(text.removeRoleNote)}
          path={`/roles/${open.role.id}`}
          onClose={close}
          onDone={() => changed(text.removed)}
        />
      ) : null}
    </Page>
  );
}

function RoleSelect({
  roles,
  value,
  onChange,
  error,
}: {
  roles: Role[];
  value: string;
  onChange: (id: string) => void;
  error?: string | undefined;
}) {
  const { say, can } = useDashboard();
  const roleName = useRoleName();
  return (
    <Field label={say(text.role)} hint={say(text.roleNote)} error={error}>
      {(props) => (
        <Select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
          {roles.map((role) => (
            // The same rule as the API's: nobody gives more than they hold.
            <option key={role.id} value={role.id} disabled={!role.permissions.every((permission) => can(permission))}>
              {role.builtIn ? roleName(role.name) : role.name}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

function AddPerson({ roles, onClose, onAdded }: { roles: Role[]; onClose: () => void; onAdded: () => void }) {
  const { say, at, can } = useDashboard();
  const allowed = roles.filter((role) => role.permissions.every((permission) => can(permission)));
  const [input, setInput] = useState({
    name: '',
    email: '',
    roleId: (allowed.find((r) => r.name === 'Viewer') ?? allowed[0])?.id ?? '',
  });
  const [added, setAdded] = useState<{ firstPassword: string | null }>();
  return (
    <Dialog title={say(text.addPerson)} onClose={onClose}>
      {added ? (
        <div className="stack">
          {added.firstPassword ? (
            <>
              <p className="legend">{say(text.password)}</p>
              <code className="secret" dir="ltr">
                {added.firstPassword}
              </code>
              <p className="soft">{say(text.passwordNote)}</p>
            </>
          ) : (
            <p>{say(text.hasAccount)}</p>
          )}
          <Button look="main" onClick={onClose}>
            {say(text.done)}
          </Button>
        </div>
      ) : (
        <Form
          saveLabel={say(text.add)}
          onCancel={onClose}
          save={async () => {
            setAdded(await api('POST', at('/members'), input));
            onAdded();
          }}
        >
          {(errors) => (
            <>
              <Field label={say(text.name)} error={errors['name']}>
                {(props) => (
                  <input
                    {...props}
                    maxLength={80}
                    value={input.name}
                    onChange={(event) => setInput({ ...input, name: event.target.value })}
                  />
                )}
              </Field>
              <Field label={say(text.email)} error={errors['email']}>
                {(props) => (
                  <input
                    {...props}
                    type="email"
                    dir="ltr"
                    value={input.email}
                    onChange={(event) => setInput({ ...input, email: event.target.value.trim() })}
                  />
                )}
              </Field>
              <RoleSelect
                roles={roles}
                value={input.roleId}
                onChange={(roleId) => setInput({ ...input, roleId })}
                error={errors['roleId']}
              />
            </>
          )}
        </Form>
      )}
    </Dialog>
  );
}

function ChangePerson({
  member,
  roles,
  onClose,
  onSaved,
}: {
  member: Member;
  roles: Role[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { say, at } = useDashboard();
  const [roleId, setRoleId] = useState(member.roleId);
  return (
    <Dialog title={member.name} onClose={onClose}>
      <Form
        saveLabel={say(text.save)}
        onCancel={onClose}
        disabled={roleId === member.roleId}
        save={async () => {
          await api('PATCH', at(`/members/${member.userId}`), { roleId });
          onSaved();
        }}
      >
        {(errors) => <RoleSelect roles={roles} value={roleId} onChange={setRoleId} error={errors['roleId']} />}
      </Form>
    </Dialog>
  );
}

function RoleForm({
  role,
  permissions,
  onClose,
  onSaved,
}: {
  role: Role | null;
  permissions: Permission[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { say, at, can } = useDashboard();
  const [name, setName] = useState(role?.name ?? '');
  const [chosen, setChosen] = useState(role?.permissions ?? []);
  return (
    <Dialog title={role ? role.name : say(text.addRole)} onClose={onClose}>
      <Form
        saveLabel={say(text.save)}
        onCancel={onClose}
        save={async () => {
          await api(role ? 'PATCH' : 'POST', at(role ? `/roles/${role.id}` : '/roles'), { name, permissions: chosen });
          onSaved();
        }}
      >
        {(errors) => (
          <>
            <Field label={say(text.name)} error={errors['name']}>
              {(props) => (
                <input {...props} maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
              )}
            </Field>
            <fieldset className="plain">
              <legend className="legend">{say(text.allows)}</legend>
              {permissions.map((permission) => (
                <label key={permission.id} className="check">
                  <input
                    type="checkbox"
                    checked={chosen.includes(permission.id)}
                    disabled={!can(permission.id)}
                    onChange={(event) =>
                      setChosen(
                        event.target.checked ? [...chosen, permission.id] : chosen.filter((id) => id !== permission.id),
                      )
                    }
                  />
                  {say(permission.label)}
                </label>
              ))}
            </fieldset>
          </>
        )}
      </Form>
    </Dialog>
  );
}

function Remove({
  title,
  note,
  path,
  onClose,
  onDone,
}: {
  title: string;
  note: string;
  path: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { say, at } = useDashboard();
  return (
    <Dialog title={title} onClose={onClose}>
      <Form
        look="danger"
        saveLabel={say(text.remove)}
        onCancel={onClose}
        save={async () => {
          await api('DELETE', at(path));
          onDone();
        }}
      >
        {() => <p>{note}</p>}
      </Form>
    </Dialog>
  );
}
