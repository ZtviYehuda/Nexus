export interface AuthUser {
  id: number;
  first_name: string;
  last_name: string;
  username: string;
  phone_number: string | null;
  email?: string | null;
  must_change_password: boolean;
  /** At most one successful login so far: the guided-tour offer is shown. */
  is_first_login?: boolean;
  is_admin: boolean;
  is_commander: boolean;
  is_division_commander?: boolean;
  department_id?: number;
  section_id?: number;
  team_id?: number;
  assigned_department_id?: number;
  assigned_section_id?: number;
  assigned_team_id?: number;
  commands_department_id?: number;
  commands_section_id?: number;
  commands_team_id?: number;
  notif_sick_leave?: boolean;
  notif_transfers?: boolean;
  notif_morning_report?: boolean;
  city?: string | null;
  birth_date?: string | null;
  emergency_contact?: string | null;
  department_name?: string | null;
  section_name?: string | null;
  team_name?: string | null;
  role_name?: string | null;
  service_type_name?: string | null;
  is_impersonated?: boolean;
  enlistment_date?: string | null;
  discharge_date?: string | null;
  assignment_date?: string | null;
  police_license?: boolean;
  security_clearance?: boolean;
  last_password_change?: string | null;
  is_temp_commander?: boolean;
  is_department_commander?: boolean;
  is_section_commander?: boolean;
  is_team_commander?: boolean;
  employee_id?: string | number | null;
  user_id?: string | number | null;
  terms_accepted?: boolean;
  terms_accepted_at?: string | null;
  active_delegate_id?: number;
  is_support?: boolean;
  roles?: string[];
  permissions?: string[];
  display_name?: string;
  uuid?: string;
  theme?: string;
  accent_color?: string;
  font_size?: string;
}

export interface LoginResponse {
  success: boolean;
  token: string;
  user: AuthUser;
}
