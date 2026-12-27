'use strict';
// One school-local schedule per effective date; saved daily punches retain their own
// schedule so changing the rules cannot retroactively change completed attendance.
const DEFAULT=Object.freeze({opening:'09:00',halfArrival:'10:00',fullDeparture:'14:00',closing:'15:00',entryCutoff:'14:30'});
const validTime=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const keys=Object.keys(DEFAULT);
function validate(body){
 const result=Object.fromEntries(keys.map(k=>[k,body?.[k]]));
 if(keys.some(k=>!validTime(result[k])))throw Object.assign(Error('Enter all five school timings in HH:MM format.'),{status:400});
 const {opening,halfArrival,fullDeparture,closing,entryCutoff}=result;
 if(!(opening<=halfArrival&&halfArrival<fullDeparture&&fullDeparture<=closing&&halfArrival<=entryCutoff&&entryCutoff<=closing&&opening<closing))
  throw Object.assign(Error('Use same-day timings: Opening ≤ Half-day arrival < Full-day departure ≤ Closing, and Half-day arrival ≤ Entry cutoff ≤ Closing.'),{status:400});
 return result;
}
const at=(date,time)=>new Date(date+'T'+time+':00+05:30');
const nextDay=date=>new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const label=time=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'numeric',minute:'2-digit'}).format(at('2026-01-01',time));
function decorate(record,now){
 if(!record)return null;
 const r={...record};if(r.status!=='Present'){r.day_result=r.status;r.late=false;r.entry_at=null;r.departure_at=null;r.departure_method=null;return r;}
 const schedule=r.shift_rules;
 r.late=!!(schedule&&r.entry_at&&Date.parse(r.entry_at)>+at(r.attendance_date,schedule.opening));
 if(r.day_override){r.day_result=r.day_override;return r;}
 if(!schedule||!r.entry_at){r.day_result='Present';return r;}
 if(!r.departure_at){r.day_result=+now>=+at(r.attendance_date,schedule.closing)?'Departure missing':'Awaiting departure';return r;}
 r.day_result=Date.parse(r.entry_at)>+at(r.attendance_date,schedule.halfArrival)||Date.parse(r.departure_at)<+at(r.attendance_date,schedule.fullDeparture)?'Half Day':'Full Day';
 return r;
}
async function setup(c){await c.query(`
 ALTER TABLE staff_attendance_days ADD COLUMN IF NOT EXISTS entry_at timestamptz;
 ALTER TABLE staff_attendance_days ADD COLUMN IF NOT EXISTS departure_at timestamptz;
 ALTER TABLE staff_attendance_days ADD COLUMN IF NOT EXISTS departure_method text;
 ALTER TABLE staff_attendance_days ADD COLUMN IF NOT EXISTS shift_rules jsonb;
 ALTER TABLE staff_attendance_days ADD COLUMN IF NOT EXISTS day_override text;
 DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='staff_attendance_days'::regclass AND conname='staff_shift_punch_check') THEN
   ALTER TABLE staff_attendance_days ADD CONSTRAINT staff_shift_punch_check CHECK(
    (entry_at IS NULL OR ((entry_at AT TIME ZONE 'Asia/Kolkata')::date=attendance_date AND shift_rules IS NOT NULL))
    AND (departure_at IS NULL OR (entry_at IS NOT NULL AND departure_at>=entry_at AND (departure_at AT TIME ZONE 'Asia/Kolkata')::date=attendance_date))
    AND (day_override IS NULL OR day_override IN ('Full Day','Half Day'))
    AND (departure_method IS NULL OR departure_method IN ('camera','manual'))
   );
  END IF;
 END $$;
 CREATE TABLE IF NOT EXISTS staff_attendance_schedules(
  user_email text NOT NULL, effective_from date NOT NULL, opening time NOT NULL, half_arrival time NOT NULL,
  full_departure time NOT NULL, closing time NOT NULL, entry_cutoff time NOT NULL,
  PRIMARY KEY(user_email,effective_from),
  CHECK(opening<=half_arrival AND half_arrival<full_departure AND full_departure<=closing AND half_arrival<=entry_cutoff AND entry_cutoff<=closing AND opening<closing)
 );
 CREATE OR REPLACE FUNCTION rf_staff_schedule_for(p_email text,p_day date) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce((SELECT jsonb_build_object('effectiveFrom',effective_from,'opening',left(opening::text,5),'halfArrival',left(half_arrival::text,5),'fullDeparture',left(full_departure::text,5),'closing',left(closing::text,5),'entryCutoff',left(entry_cutoff::text,5))
 FROM staff_attendance_schedules WHERE user_email=p_email AND effective_from<=p_day ORDER BY effective_from DESC LIMIT 1),
 '{"effectiveFrom":null,"opening":"09:00","halfArrival":"10:00","fullDeparture":"14:00","closing":"15:00","entryCutoff":"14:30"}'::jsonb);
 $$;
 CREATE OR REPLACE FUNCTION rf_staff_entry_cutoff(p_email text,p_day date) RETURNS time LANGUAGE sql STABLE AS $$
 SELECT (rf_staff_schedule_for(p_email,p_day)->>'entryCutoff')::time;
 $$;
 CREATE OR REPLACE FUNCTION rf_staff_due_day(p_email text,p_now timestamptz) RETURNS date LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN (p_now AT TIME ZONE 'Asia/Kolkata')::time>=rf_staff_entry_cutoff(p_email,(p_now AT TIME ZONE 'Asia/Kolkata')::date)
 THEN (p_now AT TIME ZONE 'Asia/Kolkata')::date ELSE (p_now AT TIME ZONE 'Asia/Kolkata')::date-1 END;
 $$;
 `);}
module.exports={DEFAULT,validTime,validate,at,nextDay,label,decorate,setup};
