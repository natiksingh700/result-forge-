'use strict';

// The minute selected on a cash receipt is the school's India-local time,
// never the server/browser timezone. The current minute is inclusive since
// the forms store minute precision (not seconds).
function indiaMinute(now = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(now).map(({type,value}) => [type,value]));
    return parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
}
function assertActualPaymentTime(date,time,now = new Date()) {
    // Callers have already validated the calendar date and HH:mm shape.
    if (date+'T'+time > indiaMinute(now))
        throw Object.assign(new Error('Actual payment date and time cannot be in the future (India time).'),{status:400});
}

module.exports={indiaMinute,assertActualPaymentTime};
