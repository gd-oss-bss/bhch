const HUB_AUTH_KEY = 'buhlo_hub_authenticated';
const EVENTS_KEY = 'buhlo_events_data';
const HOLIDAYS_KEY = 'buhlo_holidays_data';
const BIRTHDAYS_KEY = 'buhlo_birthdays_data';
const REGISTRATIONS_KEY = 'buhlo_registrations';

const DEFAULT_EVENTS = [
    {
        id: 2,
        title: '🎂🎉🥃День рождения БХЧ🍹🥂🍻',
        date: '2026-10-02',
        recurrence: 'yearly',
        time: '09:00',
        location: 'Любое место, где продают алкашку',
        description: 'Веселиться, гулять, выпивать, смеяться  и дурить до самого утра в компании лучших собутыльников.',
        participants: [],
        maxParticipants: 30
    }
];

let appEvents = [];
let countdownInterval;
let visibilityListenerAdded = false;
let targetDateString = '';
let isAuthenticated = false;
let appBirthdays = [];
let appHolidays = [];
let eventRefreshTimeout;
let weatherRefreshInterval;
let weatherRequestInProgress = false;
let weatherLastUpdated = '';
let hasWeatherData = false;
let weatherLocation = null;
let weatherLocationResolved = false;
let weatherCityResults = [];

let hubQuestionId = null;
let hubMemberName = '';

function showMemberInNav() {
    const link = document.getElementById('member-nav-link');
    const email = window.BuhloSupabase?.authUser?.email || '';
    if (link) link.title = hubMemberName || email
        ? `Вы вошли как ${hubMemberName || email}`
        : 'Личный кабинет участника';
    const adminItem = document.getElementById('admin-nav-item');
    const isAdmin = Boolean(window.BuhloSupabase?.isAdmin);
    if (adminItem) {
        adminItem.classList.toggle('hidden', !isAdmin);
        adminItem.querySelector('a')?.classList.toggle('is-active', isAdmin);
    }
}

// Участник или админ с активной сессией уже вошли — контрольный вопрос не нужен.
async function restoreMemberAccess() {
    const api = window.BuhloSupabase;
    if (!api?.configured || !api.hasStoredSession || !api.restoreSession()) return false;
    try {
        const profile = await api.getMemberProfile();
        hubMemberName = profile.username || '';
        showMemberInNav();
        return true;
    } catch (error) {
        api.signOut();
        return false;
    }
}

async function loadHubQuestion() {
    const question = document.getElementById('hub-question');
    const form = document.getElementById('hub-form');
    if (!question || !form) return;

    hubQuestionId = null;
    form.classList.add('hidden');
    question.textContent = 'Загрузка вопроса…';
    try {
        if (!window.BuhloSupabase?.configured) throw new Error('Supabase не настроен');
        const item = await window.BuhloSupabase.getHubQuestion();
        if (!item) {
            question.textContent = 'Вход временно закрыт.';
            return;
        }
        hubQuestionId = item.id;
        question.textContent = item.question;
        form.classList.remove('hidden');
    } catch (error) {
        console.warn('Контрольный вопрос недоступен:', error.message);
        question.textContent = 'Не удалось загрузить вопрос. Попробуйте позже.';
    }
}

async function checkAuth() {
    const input = document.getElementById('auth-input');
    const error = document.getElementById('auth-error');
    const val = input.value.trim();
    if (hubQuestionId === null || !val) return;

    let correct = false;
    try {
        correct = await window.BuhloSupabase.checkHubAnswer(hubQuestionId, val) === true;
    } catch (requestError) {
        console.warn('Не удалось проверить ответ:', requestError.message);
        error.textContent = 'Не удалось проверить ответ. Попробуйте позже.';
        error.style.display = 'block';
        return;
    }

    input.value = '';
    if (correct) {
        isAuthenticated = true;
        document.getElementById('auth-overlay').style.display = 'none';
        document.getElementById('main-content').style.display = 'block';
        initPage();
    } else {
        error.textContent = 'Неверно! Директор расстроится.';
        error.style.display = 'block';
        loadHubQuestion();
    }
}

function requireMemberLoginForRegistration() {
    const api = window.BuhloSupabase;
    if (api?.isMemberAuthenticated) return true;

    alert('Чтобы записаться на событие, зарегистрируйтесь или войдите под учеткой.');
    return false;
}

function logoutHub() {
    closeGalleryPhoto();
    window.BuhloSupabase?.signOut();
    hubMemberName = '';
    showMemberInNav();
    isAuthenticated = false;
    localStorage.removeItem(HUB_AUTH_KEY);
    if (countdownInterval) clearInterval(countdownInterval);
    if (eventRefreshTimeout) clearTimeout(eventRefreshTimeout);
    if (weatherRefreshInterval) clearInterval(weatherRefreshInterval);
    document.getElementById('main-content').style.display = 'none';
    document.getElementById('auth-overlay').style.display = 'flex';
    document.getElementById('auth-input').value = '';
    document.getElementById('hub-email').value = '';
    document.getElementById('hub-password').value = '';
    document.getElementById('remember-auth').checked = false;
    showLoginStep();
    window.scrollTo(0, 0);
}

function showAuthError(message) {
    const error = document.getElementById('auth-error');
    error.textContent = message;
    error.style.display = message ? 'block' : 'none';
}

function showGuestStep() {
    showAuthError('');
    document.getElementById('auth-login-step').classList.add('hidden');
    document.getElementById('auth-guest-step').classList.remove('hidden');
    loadHubQuestion();
}

function showLoginStep() {
    showAuthError('');
    document.getElementById('auth-guest-step').classList.add('hidden');
    document.getElementById('auth-login-step').classList.remove('hidden');
}

async function loginHub(event) {
    if (event) event.preventDefault();
    const api = window.BuhloSupabase;
    const email = document.getElementById('hub-email').value.trim();
    const password = document.getElementById('hub-password').value;
    if (!email || !password) {
        showAuthError('Введите email и пароль.');
        return false;
    }
    const button = document.getElementById('hub-login-button');
    button.disabled = true;
    try {
        if (!api?.configured) throw new Error('Supabase не настроен');
        await api.signInUnified(email, password, document.getElementById('remember-auth').checked);
        try {
            const profile = await api.getMemberProfile();
            hubMemberName = profile.username || '';
        } catch (profileError) {
            hubMemberName = '';
        }
        showMemberInNav();
        document.getElementById('hub-password').value = '';
        showAuthError('');
        isAuthenticated = true;
        document.getElementById('auth-overlay').style.display = 'none';
        document.getElementById('main-content').style.display = 'block';
        initPage();
    } catch (error) {
        api?.signOut();
        document.getElementById('hub-password').value = '';
        showAuthError(error.message);
    } finally {
        button.disabled = false;
    }
    return false;
}

// Форматирование даты из YYYY-MM-DD в DD.MM.YYYY
function formatDateDisplay(dateString) {
    if (!dateString) return '';
    const [year, month, day] = dateString.split('-');
    return `${day}.${month}.${year}`;
}

// Парсинг даты из DD.MM.YYYY в YYYY-MM-DD
function parseDateInput(displayString) {
    if (!displayString) return '';
    const parts = displayString.split('.');
    if (parts.length !== 3) return '';
    const [day, month, year] = parts;
    if (!/^\d{2}$/.test(day) || !/^\d{2}$/.test(month) || !/^\d{4}$/.test(year)) return '';
    return `${year}-${month}-${day}`;
}

window.onload = async function() {
    const authInput = document.getElementById('auth-input');
    if (authInput) {
        authInput.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                checkAuth();
            }
        });
    }

    const dateInput = document.getElementById('destination-date');
    const dateDisplay = document.getElementById('destination-date-display');
    
    if (dateDisplay && dateInput) {
        dateDisplay.addEventListener('input', (e) => {
            const parsed = parseDateInput(e.target.value);
            if (parsed) {
                dateInput.value = parsed;
                updateCustomDate(parsed);
            }
        });
    }

    localStorage.removeItem(HUB_AUTH_KEY);
    isAuthenticated = await restoreMemberAccess();
    if (!isAuthenticated) {
        document.getElementById('auth-overlay').style.display = 'flex';
        document.getElementById('main-content').style.display = 'none';
        showLoginStep();
        loadHubQuestion();
    } else {
        document.getElementById('auth-overlay').style.display = 'none';
        document.getElementById('main-content').style.display = 'block';
        initPage();
    }
    
    const today = new Date().toISOString().split('T')[0];
    if (dateInput) dateInput.min = today;
};

window.onbeforeunload = function() {
    isAuthenticated = false;
};

const TIMER_EVENT_ID = 1790676565667;
let manualTargetDate = null;

function getFallbackTimerDate() {
    const now = new Date();
    const year = now.getFullYear();
    return now > new Date(`${year}-07-17`) ? `${year + 1}-07-17` : `${year}-07-17`;
}

function getTimerEventTarget() {
    const event = appEvents.find(item => Number(item.id) === TIMER_EVENT_ID);
    if (!event || !isValidEventDate(event.date)) return null;
    const today = new Date();
    const date = event.recurrence ? getNextEventDate(event, today) : event.date;
    if (!date || date < getLocalDateString(today)) return null;
    const time = /^\d{2}:\d{2}/.test(event.time || '') ? event.time.slice(0, 5) : '00:00';
    return { date, time };
}

function updateTimerFromEvents() {
    if (manualTargetDate) return;
    const target = getTimerEventTarget() || { date: getFallbackTimerDate(), time: '00:00' };
    const dateInput = document.getElementById('destination-date');
    const dateDisplay = document.getElementById('destination-date-display');
    if (dateInput) dateInput.value = target.date;
    if (dateDisplay) dateDisplay.value = formatDateDisplay(target.date);
    targetDateString = `${target.date}T${target.time}:00`;
    startTimer();
}

function initPage() {
    updateTimerFromEvents();
    calculateAlcohol();
    initWeatherWidget();
    loadEvents();
    loadBirthdays();
    loadHolidays();
    loadGallery();
    loadInfoPosts();
    trackSiteVisit();
    scheduleEventRefresh();
    if (!visibilityListenerAdded) {
        visibilityListenerAdded = true;
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && isAuthenticated) loadEvents();
        });
    }
}

function getWeatherCondition(code, isDay) {
    const conditions = {
        0: ['Ясно', isDay ? '☀️' : '🌙'],
        1: ['Преимущественно ясно', isDay ? '🌤️' : '🌙'],
        2: ['Переменная облачность', '⛅'],
        3: ['Пасмурно', '☁️'],
        45: ['Туман', '🌫️'],
        48: ['Изморозь', '🌫️'],
        51: ['Лёгкая морось', '🌦️'],
        53: ['Морось', '🌦️'],
        55: ['Сильная морось', '🌧️'],
        56: ['Ледяная морось', '🌧️'],
        57: ['Сильная ледяная морось', '🌧️'],
        61: ['Небольшой дождь', '🌧️'],
        63: ['Дождь', '🌧️'],
        65: ['Сильный дождь', '🌧️'],
        66: ['Ледяной дождь', '🌧️'],
        67: ['Сильный ледяной дождь', '🌧️'],
        71: ['Небольшой снег', '🌨️'],
        73: ['Снег', '🌨️'],
        75: ['Сильный снег', '❄️'],
        77: ['Снежная крупа', '🌨️'],
        80: ['Кратковременный дождь', '🌦️'],
        81: ['Ливень', '🌧️'],
        82: ['Сильный ливень', '🌧️'],
        85: ['Снегопад', '🌨️'],
        86: ['Сильный снегопад', '❄️'],
        95: ['Гроза', '⛈️'],
        96: ['Гроза с градом', '⛈️'],
        99: ['Сильная гроза с градом', '⛈️']
    };
    return conditions[code] || ['Погодные условия неизвестны', '🌡️'];
}

function formatWeatherValue(value, unit, digits = 0) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '';
    const formatted = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value);
    return unit ? `${formatted} ${unit}` : formatted;
}

function getWindDirection(degrees) {
    if (typeof degrees !== 'number' || !Number.isFinite(degrees)) return '';
    const directions = ['с', 'с-в', 'в', 'ю-в', 'ю', 'ю-з', 'з', 'с-з'];
    return directions[Math.round(degrees / 45) % directions.length];
}

function formatWeatherTime(value) {
    if (typeof value !== 'string') return '';
    return value.match(/T(\d{2}:\d{2})/)?.[1] || '';
}

function renderWeatherDetails(weather) {
    const details = document.getElementById('weather-details');
    const { current, current_units: units, daily } = weather;
    const windSpeed = formatWeatherValue(current.wind_speed_10m, units.wind_speed_10m);
    const windDirection = getWindDirection(current.wind_direction_10m);
    const wind = [windSpeed, windDirection].filter(Boolean).join(', ');
    const sunrise = formatWeatherTime(daily?.sunrise?.[0]);
    const sunset = formatWeatherTime(daily?.sunset?.[0]);
    const rows = [
        ['Ощущается как', formatWeatherValue(current.apparent_temperature, units.apparent_temperature, 1)],
        ['Влажность', formatWeatherValue(current.relative_humidity_2m, units.relative_humidity_2m)],
        ['Ветер', wind],
        ['Осадки', formatWeatherValue(current.precipitation, units.precipitation, 1)],
        ['Облачность', formatWeatherValue(current.cloud_cover, units.cloud_cover)],
        ['Давление', formatWeatherValue(current.pressure_msl, units.pressure_msl)],
        ['Восход', sunrise],
        ['Закат', sunset]
    ].filter(([, value]) => value);

    details.replaceChildren();
    rows.forEach(([label, value]) => {
        const term = document.createElement('dt');
        const description = document.createElement('dd');
        term.textContent = label;
        description.textContent = value;
        details.append(term, description);
    });
    const toggle = document.getElementById('weather-toggle');
    details.hidden = rows.length === 0 || toggle?.getAttribute('aria-expanded') !== 'true';
}

function renderWeatherForecast(weather) {
    const forecast = document.getElementById('weather-week-forecast');
    const toggle = document.getElementById('weather-week-toggle');
    const daily = weather.daily;
    const dailyUnits = weather.daily_units;
    if (!forecast || !toggle || !daily?.time?.length ||
        !Array.isArray(daily.weather_code) ||
        !Array.isArray(daily.temperature_2m_max) ||
        !Array.isArray(daily.temperature_2m_min)) {
        throw new Error('Ответ Open-Meteo не содержит недельный прогноз');
    }

    forecast.replaceChildren();
    daily.time.forEach((date, index) => {
        const [year, month, day] = date.split('-').map(Number);
        const dateValue = new Date(year, month - 1, day);
        const dayLabel = new Intl.DateTimeFormat('ru-RU', {
            weekday: 'short',
            day: 'numeric',
            month: 'short'
        }).format(dateValue);
        const [condition, icon] = getWeatherCondition(daily.weather_code[index], true);
        const row = document.createElement('div');
        row.className = 'weather-forecast-day';

        const dateLabel = document.createElement('span');
        dateLabel.className = 'weather-forecast-date';
        dateLabel.textContent = dayLabel;

        const weatherLabel = document.createElement('span');
        weatherLabel.className = 'weather-forecast-condition';
        weatherLabel.textContent = `${icon} ${condition}`;

        const temperatures = document.createElement('span');
        temperatures.className = 'weather-forecast-temperatures';
        temperatures.textContent = `${formatWeatherValue(daily.temperature_2m_min[index], dailyUnits.temperature_2m_min)} / ${formatWeatherValue(daily.temperature_2m_max[index], dailyUnits.temperature_2m_max)}`;

        const precipitation = document.createElement('span');
        precipitation.className = 'weather-forecast-precipitation';
        const probability = daily.precipitation_probability_max?.[index];
        precipitation.textContent = typeof probability === 'number' ? `Осадки ${probability}%` : '';

        row.append(dateLabel, weatherLabel, temperatures, precipitation);
        forecast.append(row);
    });
    toggle.hidden = false;
}

function showWeatherCityForm(message) {
    const form = document.getElementById('weather-city-form');
    const updated = document.getElementById('weather-updated');
    const toggle = document.getElementById('weather-toggle');
    const error = document.getElementById('weather-error');
    if (!form || !updated || !toggle || !error) return;

    updated.textContent = message;
    form.hidden = false;
    toggle.disabled = true;
    error.hidden = true;
    document.getElementById('weather-retry').hidden = true;
}

function requestWeatherLocation() {
    if (!navigator.geolocation) {
        weatherLocationResolved = true;
        showWeatherCityForm('Геолокация не поддерживается браузером');
        return;
    }

    const updated = document.getElementById('weather-updated');
    if (updated) updated.textContent = 'Запрашиваем геолокацию…';
    try {
        navigator.geolocation.getCurrentPosition(
            position => {
                weatherLocationResolved = true;
                weatherLocation = {
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude,
                    label: 'Ваше местоположение',
                    timezone: 'auto'
                };
                document.getElementById('weather-location').textContent = weatherLocation.label;
                document.getElementById('weather-widget').setAttribute('aria-label', 'Погода: ваше местоположение');
                document.getElementById('weather-city-form').hidden = true;
                loadCurrentWeather();
            },
            error => {
                weatherLocationResolved = true;
                const message = error.code === error.PERMISSION_DENIED
                    ? 'Доступ к геолокации запрещён. Укажите город вручную.'
                    : 'Не удалось определить местоположение. Укажите город вручную.';
                showWeatherCityForm(message);
            },
            { enableHighAccuracy: false, maximumAge: 15 * 60 * 1000, timeout: 10000 }
        );
    } catch (error) {
        weatherLocationResolved = true;
        console.warn('Не удалось запросить геолокацию:', error);
        showWeatherCityForm('Геолокация недоступна. Укажите город вручную.');
    }
}

async function searchWeatherCity(event) {
    event.preventDefault();
    const input = document.getElementById('weather-city');
    const status = document.getElementById('weather-city-status');
    const resultsSelect = document.getElementById('weather-city-results');
    const resultsLabel = document.getElementById('weather-city-results-label');
    const useButton = document.getElementById('weather-city-use');
    const searchButton = document.getElementById('weather-city-search');
    const city = input.value.trim();
    if (city.length < 2) {
        status.textContent = 'Введите не менее двух символов.';
        status.hidden = false;
        return;
    }

    searchButton.disabled = true;
    status.textContent = 'Ищем город…';
    status.hidden = false;
    resultsSelect.hidden = true;
    resultsLabel.hidden = true;
    useButton.hidden = true;
    weatherCityResults = [];

    const params = new URLSearchParams({ name: city, count: '5', language: 'ru', format: 'json' });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Open-Meteo Geocoding вернул HTTP ${response.status}`);
        const data = await response.json();
        weatherCityResults = (data.results || []).filter(result =>
            typeof result.latitude === 'number' && typeof result.longitude === 'number');
        if (!weatherCityResults.length) {
            status.textContent = 'Город не найден. Проверьте название и попробуйте ещё раз.';
            return;
        }

        resultsSelect.replaceChildren();
        weatherCityResults.forEach((result, index) => {
            const option = document.createElement('option');
            const place = [result.name, result.admin1, result.country].filter(Boolean).join(', ');
            option.value = String(index);
            option.textContent = place;
            resultsSelect.append(option);
        });
        resultsSelect.hidden = weatherCityResults.length === 1;
        resultsLabel.hidden = weatherCityResults.length === 1;
        useButton.hidden = weatherCityResults.length === 1;
        status.hidden = true;
        if (weatherCityResults.length === 1) selectWeatherCity(0);
    } catch (error) {
        console.warn('Не удалось найти город для погоды:', error);
        status.textContent = 'Не удалось выполнить поиск города. Проверьте подключение и повторите попытку.';
        status.hidden = false;
    } finally {
        clearTimeout(timeout);
        searchButton.disabled = false;
    }
}

function selectWeatherCity(index) {
    const result = weatherCityResults[index];
    if (!result) return;
    weatherLocation = {
        latitude: result.latitude,
        longitude: result.longitude,
        label: [result.name, result.admin1, result.country].filter(Boolean).join(', '),
        timezone: result.timezone || 'auto'
    };
    weatherLocationResolved = true;
    document.getElementById('weather-location').textContent = weatherLocation.label;
    document.getElementById('weather-widget').setAttribute('aria-label', `Погода: ${weatherLocation.label}`);
    document.getElementById('weather-city-form').hidden = true;
    document.getElementById('weather-error').hidden = true;
    const forecastToggle = document.getElementById('weather-week-toggle');
    forecastToggle.setAttribute('aria-expanded', 'false');
    forecastToggle.textContent = 'Показать погоду на неделю';
    document.getElementById('weather-week-forecast').hidden = true;
    loadCurrentWeather();
}

async function loadCurrentWeather() {
    if (weatherRequestInProgress) return;
    const toggle = document.getElementById('weather-toggle');
    const updated = document.getElementById('weather-updated');
    const errorMessage = document.getElementById('weather-error');
    const retry = document.getElementById('weather-retry');
    const temperature = document.getElementById('weather-temperature');
    const description = document.getElementById('weather-description');
    const icon = document.getElementById('weather-icon');
    if (!toggle || !updated || !errorMessage || !retry || !temperature || !description || !icon || !weatherLocation) return;

    weatherRequestInProgress = true;
    errorMessage.hidden = true;
    retry.hidden = true;
    document.getElementById('weather-city-form').hidden = true;
    updated.textContent = hasWeatherData ? 'Обновление…' : 'Загрузка погоды…';
    const params = new URLSearchParams({
        latitude: String(weatherLocation.latitude),
        longitude: String(weatherLocation.longitude),
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m',
        daily: 'sunrise,sunset,weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        timezone: weatherLocation.timezone,
        forecast_days: '7'
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Open-Meteo вернул HTTP ${response.status}`);
        const weather = await response.json();
        const current = weather.current;
        if (!current || typeof current.temperature_2m !== 'number' ||
            typeof current.weather_code !== 'number' || !weather.current_units) {
            throw new Error('Ответ Open-Meteo не содержит текущую погоду');
        }

        const [condition, weatherIcon] = getWeatherCondition(current.weather_code, current.is_day === 1);
        temperature.textContent = formatWeatherValue(current.temperature_2m, weather.current_units.temperature_2m, 1);
        description.textContent = condition;
        icon.textContent = weatherIcon;
        renderWeatherDetails(weather);
        renderWeatherForecast(weather);
        weatherLastUpdated = formatWeatherTime(current.time);
        updated.textContent = weatherLastUpdated ? `Обновлено в ${weatherLastUpdated}` : 'Данные обновлены';
        toggle.disabled = false;
        hasWeatherData = true;
    } catch (error) {
        console.warn('Не удалось загрузить погоду:', error);
        errorMessage.textContent = hasWeatherData
            ? 'Не удалось обновить данные; показана предыдущая погода.'
            : 'Не удалось загрузить погоду. Проверьте подключение и попробуйте ещё раз.';
        errorMessage.hidden = false;
        retry.hidden = false;
        updated.textContent = hasWeatherData && weatherLastUpdated
            ? `Последние данные: ${weatherLastUpdated}`
            : 'Нет данных';
    } finally {
        clearTimeout(timeout);
        weatherRequestInProgress = false;
    }
}

function initWeatherWidget() {
    const toggle = document.getElementById('weather-toggle');
    const details = document.getElementById('weather-details');
    const retry = document.getElementById('weather-retry');
    if (!toggle || !details || !retry) return;

    toggle.onclick = () => {
        const expanded = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!expanded));
        details.hidden = expanded;
    };
    const weekToggle = document.getElementById('weather-week-toggle');
    const weekForecast = document.getElementById('weather-week-forecast');
    weekToggle.onclick = () => {
        const expanded = weekToggle.getAttribute('aria-expanded') === 'true';
        weekToggle.setAttribute('aria-expanded', String(!expanded));
        weekToggle.textContent = expanded ? 'Показать погоду на неделю' : 'Скрыть прогноз на неделю';
        weekForecast.hidden = expanded;
    };
    retry.onclick = () => {
        if (weatherLocation) loadCurrentWeather();
        else requestWeatherLocation();
    };
    document.getElementById('weather-city-form').addEventListener('submit', searchWeatherCity);
    document.getElementById('weather-city-use').onclick = () => {
        selectWeatherCity(Number(document.getElementById('weather-city-results').value));
    };
    if (!weatherLocationResolved) requestWeatherLocation();
    if (weatherRefreshInterval) clearInterval(weatherRefreshInterval);
    weatherRefreshInterval = setInterval(() => {
        if (isAuthenticated) loadCurrentWeather();
    }, 30 * 60 * 1000);
}

function trackSiteVisit() {
    if (!window.BuhloSupabase?.configured) return;
    try {
        let visitorId = localStorage.getItem('buhlo_visitor_id');
        if (!visitorId) {
            visitorId = crypto.randomUUID();
            localStorage.setItem('buhlo_visitor_id', visitorId);
        }
        window.BuhloSupabase.logSiteVisit(visitorId, 'hub').catch(() => {});
    } catch (error) {
        // статистика не должна ломать сайт
    }
}

function getLocalDateString(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function getRegistrationMap(key) {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
        throw new Error('Ожидался объект регистраций');
    } catch (error) {
        console.warn(`Повреждён локальный ключ ${key}:`, error.message);
        return {};
    }
}

function isValidEventDate(dateString) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) return false;
    const date = new Date(`${dateString}T00:00:00`);
    return !Number.isNaN(date.getTime()) && getLocalDateString(date) === dateString;
}

function getNextYearlyEventDate(dateString, today) {
    if (!isValidEventDate(dateString)) return null;
    const monthDay = dateString.slice(5);
    for (let year = today.getFullYear(); year <= today.getFullYear() + 8; year++) {
        const candidateString = `${year}-${monthDay}`;
        if (!isValidEventDate(candidateString)) continue;
        if (candidateString >= getLocalDateString(today)) return candidateString;
    }
    return null;
}

const EVENT_RECURRENCES = ['daily', 'weekly', 'monthly', 'yearly'];

function getNextEventDate(event, today) {
    if (event.recurrence === 'yearly') return getNextYearlyEventDate(event.date, today);
    if (!isValidEventDate(event.date)) return null;
    const todayString = getLocalDateString(today);
    if (event.date >= todayString) return event.date;
    const [year, month, day] = event.date.split('-').map(Number);
    const start = new Date(year, month - 1, day);
    const current = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (event.recurrence === 'daily') return todayString;
    if (event.recurrence === 'weekly') {
        const diffDays = Math.round((current - start) / 86400000);
        current.setDate(current.getDate() + ((7 - diffDays % 7) % 7));
        return getLocalDateString(current);
    }
    if (event.recurrence === 'monthly') {
        for (let offset = 0; offset <= 1; offset++) {
            const monthStart = new Date(current.getFullYear(), current.getMonth() + offset, 1);
            const lastDay = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
            monthStart.setDate(Math.min(day, lastDay));
            const candidate = getLocalDateString(monthStart);
            if (candidate >= todayString) return candidate;
        }
    }
    return null;
}

function getEventDisplayStart(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    const displayStart = new Date(year, month - 3, 1);
    const startDay = Math.min(day, new Date(year, month - 2, 0).getDate());
    displayStart.setDate(startDay);
    return getLocalDateString(displayStart);
}

function getVisibleEvents(today = new Date()) {
    const todayString = getLocalDateString(today);
    return appEvents.flatMap(event => {
        if (EVENT_RECURRENCES.includes(event.recurrence)) {
            const date = getNextEventDate(event, today);
            if (!date) return [];
            if (todayString < getEventDisplayStart(date)) return [];
            return [{ ...event, date }];
        }
        if (isValidEventDate(event.date) &&
            (event.date < todayString || todayString < getEventDisplayStart(event.date))) return [];
        return [event];
    });
}

function scheduleEventRefresh() {
    if (eventRefreshTimeout) clearTimeout(eventRefreshTimeout);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 50);
    eventRefreshTimeout = setTimeout(() => {
        renderEvents();
        scheduleEventRefresh();
    }, tomorrow.getTime() - Date.now());
}

function updateCustomDate(val) {
    if (!val) return;
    manualTargetDate = val;
    targetDateString = val + 'T00:00:00';
    
    const dateDisplay = document.getElementById('destination-date-display');
    if (dateDisplay) {
        dateDisplay.value = formatDateDisplay(val);
    }
    
    console.log('Date updated to:', targetDateString);
    startTimer();
}

function startTimer() {
    if (countdownInterval) clearInterval(countdownInterval);

    function tick() {
        try {
            const target = new Date(targetDateString);
            const now = new Date();
            const difference = target.getTime() - now.getTime();

            console.log('Tick - Target:', target, 'Now:', now, 'Diff:', difference);

            if (difference <= 0) {
                ['days', 'hours', 'minutes', 'seconds'].forEach(id => {
                    const elem = document.getElementById(id);
                    if (elem) elem.innerText = '00';
                });
                console.log('Timer reached 00');
                if (countdownInterval) clearInterval(countdownInterval);
                return;
            }

            const d = Math.floor(difference / (1000 * 60 * 60 * 24));
            const h = Math.floor((difference % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
            const m = Math.floor((difference % (1000 * 60 * 60)) / (1000 * 60));
            const s = Math.floor((difference % (1000 * 60)) / 1000);

            const daysElem = document.getElementById('days');
            const hoursElem = document.getElementById('hours');
            const minutesElem = document.getElementById('minutes');
            const secondsElem = document.getElementById('seconds');

            if (daysElem) daysElem.innerText = d < 10 ? '0' + d : d;
            if (hoursElem) hoursElem.innerText = h < 10 ? '0' + h : h;
            if (minutesElem) minutesElem.innerText = m < 10 ? '0' + m : m;
            if (secondsElem) secondsElem.innerText = s < 10 ? '0' + s : s;
        } catch (e) {
            console.error('Timer error:', e);
        }
    }

    tick();
    countdownInterval = setInterval(tick, 1000);
}

function calculateAlcohol() {
    const people = parseInt(document.getElementById('calc-people').value) || 0;
    const days = parseInt(document.getElementById('calc-days').value) || 0;
    const intensity = document.getElementById('calc-intensity').value;

    let coeffHard = 0.25;
    let coeffLight = 0.35;
    let coeffBeer = 0.7;
    let coeffWater = 1.5;

    if (intensity === 'light') {
        coeffHard = 0.15; coeffLight = 0.25; coeffBeer = 0.4; coeffWater = 1.0;
    } else if (intensity === 'hard') {
        coeffHard = 0.45; coeffLight = 0.4; coeffBeer = 1.2; coeffWater = 2.5;
    }

    document.getElementById('res-hard').innerText = (people * coeffHard * days).toFixed(1) + ' л';
    document.getElementById('res-light').innerText = (people * coeffLight * days).toFixed(1) + ' л';
    document.getElementById('res-beer').innerText = (people * coeffBeer * days).toFixed(1) + ' л';
    document.getElementById('res-water').innerText = (people * coeffWater * days).toFixed(1) + ' л';
    document.getElementById('res-coal').innerText = Math.ceil((people * days) / 5) + ' шт';
}

function getSavedEvents() {
    const raw = localStorage.getItem(EVENTS_KEY);
    if (!raw) {
        localStorage.setItem(EVENTS_KEY, JSON.stringify(DEFAULT_EVENTS));
        return DEFAULT_EVENTS;
    }

    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : parsed.events || DEFAULT_EVENTS;
    } catch (error) {
        return DEFAULT_EVENTS;
    }
}

async function syncLocalRegistrations() {
    const registrations = getRegistrationMap(REGISTRATIONS_KEY);
    const keys = getRegistrationMap('buhlo_registration_keys');
    let changed = false;
    for (const registrationId of Object.keys(registrations)) {
        const key = registrations[registrationId]?.key;
        if (typeof key !== 'string') continue;
        try {
            const eventId = Number(registrationId.split(':').pop());
            if (await window.BuhloSupabase.hasRegistration(eventId, key) === false) {
                delete registrations[registrationId];
                delete keys[registrationId];
                changed = true;
            }
        } catch (error) {
            console.warn('Не удалось проверить регистрацию в базе:', error.message);
            return;
        }
    }
    if (changed) {
        localStorage.setItem(REGISTRATIONS_KEY, JSON.stringify(registrations));
        localStorage.setItem('buhlo_registration_keys', JSON.stringify(keys));
    }
}

async function loadEvents() {
    if (window.BuhloSupabase?.configured) {
        try {
            const remoteEvents = await window.BuhloSupabase.getEvents();
            appEvents = remoteEvents;
            localStorage.setItem(EVENTS_KEY, JSON.stringify(appEvents));
            updateTimerFromEvents();
            await syncLocalRegistrations();
            renderEvents();
            return;
        } catch (error) {
            console.warn('Supabase events unavailable; using browser cache:', error.message);
        }
    }

    appEvents = getSavedEvents();
    updateTimerFromEvents();
    renderEvents();
}

let galleryCategories = [];
let galleryPhotos = [];
let galleryActiveCategory = 'all';
let galleryVisible = [];
let galleryObserver = null;
let galleryLightboxIndex = -1;
let galleryLightboxUrl = '';

async function loadGallery() {
    const container = document.getElementById('gallery-container');
    if (!container || !window.BuhloSupabase?.configured) return;
    try {
        [galleryCategories, galleryPhotos] = await Promise.all([
            window.BuhloSupabase.getGalleryCategories(),
            window.BuhloSupabase.getGalleryPhotos()
        ]);
        if (galleryActiveCategory !== 'all' &&
            !galleryCategories.some(category => category.id === galleryActiveCategory)) {
            galleryActiveCategory = 'all';
        }
        renderGallery();
    } catch (error) {
        console.warn('Галерея недоступна:', error.message);
        container.innerHTML = '<p class="muted-message">Не удалось загрузить галерею.</p>';
    }
}

function renderGallery() {
    const tabs = document.getElementById('gallery-tabs');
    const container = document.getElementById('gallery-container');
    if (!tabs || !container) return;

    const countFor = id => galleryPhotos.filter(photo => photo.category_id === id).length;
    const items = [{ id: 'all', name: 'Все', count: galleryPhotos.length }]
        .concat(galleryCategories.map(category => ({ ...category, count: countFor(category.id) })));
    tabs.innerHTML = galleryCategories.length ? items.map(item => `
        <button type="button" class="gallery-tab${item.id === galleryActiveCategory ? ' active' : ''}"
            onclick="selectGalleryCategory('${item.id}')">${escapeHtml(item.name)} (${item.count})</button>
    `).join('') : '';

    galleryVisible = galleryActiveCategory === 'all'
        ? galleryPhotos
        : galleryPhotos.filter(photo => photo.category_id === galleryActiveCategory);

    if (galleryObserver) galleryObserver.disconnect();
    container.querySelectorAll('img[data-blob]').forEach(image => URL.revokeObjectURL(image.dataset.blob));

    if (!galleryVisible.length) {
        container.innerHTML = '<p class="muted-message">Фотографий пока нет.</p>';
        return;
    }

    container.innerHTML = galleryVisible.map((photo, index) => `
        <figure class="film-frame" onclick="openGalleryPhoto(${index})">
            <div class="film-photo"><img alt="${escapeHtml(photo.caption || 'Фото встреч')}" data-path="${escapeHtml(photo.thumb_path || photo.path)}" data-full="${escapeHtml(photo.path)}" /></div>
            <figcaption>${escapeHtml(photo.caption || '')}</figcaption>
        </figure>
    `).join('');
    container.scrollLeft = 0;

    const loadThumb = async image => {
        try {
            image.src = await window.BuhloSupabase.getStorageBlobUrl(image.dataset.path);
            image.dataset.blob = image.src;
        } catch (error) {
            if (image.dataset.path !== image.dataset.full) {
                image.dataset.path = image.dataset.full;
                loadThumb(image);
            } else {
                image.closest('.film-photo').classList.add('film-error');
            }
        }
    };
    const images = container.querySelectorAll('img[data-path]');
    if ('IntersectionObserver' in window) {
        galleryObserver = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (!entry.isIntersecting) return;
                galleryObserver.unobserve(entry.target);
                loadThumb(entry.target);
            });
        }, { root: container, rootMargin: '300px' });
        images.forEach(image => galleryObserver.observe(image));
    } else {
        images.forEach(loadThumb);
    }
}

let infoPosts = [];
let infoShowAll = false;
let infoLikes = [];
const INFO_POSTS_LIMIT = 3;

function safeExternalUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
    } catch (error) {
        return '';
    }
}

async function loadInfoPosts() {
    const container = document.getElementById('info-posts');
    if (!container || !window.BuhloSupabase?.configured) return;
    try {
        infoPosts = await window.BuhloSupabase.getInfoPosts();
        infoLikes = await window.BuhloSupabase.getInfoLikes().catch(() => []);
    } catch (error) {
        console.warn('🍉Инфо от Арбузика🍉 недоступно:', error.message);
        container.innerHTML = '<p class="muted-message">Не удалось загрузить информацию.</p>';
        return;
    }
    renderInfoPosts();
}

function renderInfoPosts() {
    const container = document.getElementById('info-posts');
    container.querySelectorAll('img[data-blob]').forEach(image => URL.revokeObjectURL(image.dataset.blob));
    if (!infoPosts.length) {
        container.innerHTML = '<p class="muted-message">Пока ничего нет.</p>';
        return;
    }
    const visiblePosts = infoShowAll ? infoPosts : infoPosts.slice(0, INFO_POSTS_LIMIT);
    container.innerHTML = visiblePosts.map((post, postIndex) => {
        const link = safeExternalUrl(post.link_url || '');
        const hasExtra = Boolean(link) || post.photos.length > 0;
        return `
            <article class="info-post collapsed" data-extra="${hasExtra}">
                <h3>${escapeHtml(post.title)}</h3>
                <span class="info-post-date">${formatDate(post.created_at.slice(0, 10))}</span>
                ${post.body ? `<p class="info-post-body">${escapeHtml(post.body)}</p>` : ''}
                <div class="info-post-extra">
                    ${link ? `<a class="info-post-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">🔗 Открыть ссылку</a>` : ''}
                    ${post.photos.length ? `<div class="info-post-images">${post.photos.map((photo, photoIndex) => `
                        <img alt="${escapeHtml(post.title)}" data-path="${escapeHtml(photo.thumb_path || photo.path)}" onclick="openInfoPhoto(${postIndex}, ${photoIndex})" />
                    `).join('')}</div>` : ''}
                </div>
                <div class="info-post-actions">
                    <button type="button" class="info-post-toggle hidden" onclick="toggleInfoPost(this)">Развернуть ▾</button>
                    ${renderInfoLike(post)}
                </div>
            </article>`;
    }).join('') + (infoPosts.length > INFO_POSTS_LIMIT
        ? `<button type="button" class="info-posts-more" onclick="toggleInfoPosts()">${infoShowAll ? 'Показать меньше ▴' : `Показать все записи (${infoPosts.length}) ▾`}</button>`
        : '');
    container.querySelectorAll('.info-post').forEach(article => {
        const body = article.querySelector('.info-post-body');
        const truncated = body && body.scrollHeight > body.clientHeight + 1;
        if (truncated || article.dataset.extra === 'true') {
            article.querySelector('.info-post-toggle').classList.remove('hidden');
        } else {
            article.classList.remove('collapsed');
        }
    });
    container.querySelectorAll('img[data-path]').forEach(async image => {
        try {
            image.src = await window.BuhloSupabase.getStorageBlobUrl(image.dataset.path);
            image.dataset.blob = image.src;
        } catch (error) {
            image.classList.add('info-image-error');
        }
    });
}

function renderInfoLike(post) {
    const likes = infoLikes.filter(like => like.post_id === post.id);
    const myId = window.BuhloSupabase.authUser?.id;
    const mine = Boolean(myId) && likes.some(like => like.user_id === myId);
    const names = likes.map(like => like.username).join(', ');
    const title = likes.length ? `🍾 ${names}` : 'Пока никто не поставил 🍾';
    return `<button type="button" class="info-like${mine ? ' liked' : ''}" title="${escapeHtml(title)}" aria-pressed="${mine}" onclick="toggleInfoLike(${post.id})">🍾 <span>${likes.length}</span></button>`;
}

async function toggleInfoLike(postId) {
    const api = window.BuhloSupabase;
    if (!api.isMemberAuthenticated) {
        alert('Чтобы поставить 🍾, войдите в личный кабинет.');
        return;
    }
    const mine = infoLikes.some(like => like.post_id === postId && like.user_id === api.authUser.id);
    try {
        await api.setInfoLike(postId, !mine);
        infoLikes = await api.getInfoLikes();
    } catch (error) {
        alert(`Не удалось сохранить 🍾: ${error.message}`);
        return;
    }
    renderInfoPosts();
}

function toggleInfoPost(button) {
    const article = button.closest('.info-post');
    const collapsed = article.classList.toggle('collapsed');
    button.textContent = collapsed ? 'Развернуть ▾' : 'Свернуть ▴';
}

function toggleInfoPosts() {
    infoShowAll = !infoShowAll;
    renderInfoPosts();
}

function openInfoPhoto(postIndex, photoIndex) {
    const post = infoPosts[postIndex];
    if (!post) return;
    galleryVisible = post.photos.map(photo => ({ path: photo.path, caption: post.title }));
    openGalleryPhoto(photoIndex);
}

function selectGalleryCategory(id) {
    galleryActiveCategory = id === 'all' ? 'all' : Number(id);
    renderGallery();
}

function getGalleryLightbox() {
    let box = document.getElementById('gallery-lightbox');
    if (box) return box;
    box = document.createElement('div');
    box.id = 'gallery-lightbox';
    box.className = 'gallery-lightbox hidden';
    box.innerHTML = `
        <button type="button" class="lightbox-close" aria-label="Закрыть">✕</button>
        <button type="button" class="lightbox-nav lightbox-prev" aria-label="Назад">‹</button>
        <div class="lightbox-content">
            <div class="lightbox-status">Загрузка…</div>
            <img class="lightbox-image hidden" alt="" />
            <div class="lightbox-caption"></div>
        </div>
        <button type="button" class="lightbox-nav lightbox-next" aria-label="Вперёд">›</button>
    `;
    box.addEventListener('click', event => {
        if (event.target === box) closeGalleryPhoto();
    });
    box.querySelector('.lightbox-close').addEventListener('click', closeGalleryPhoto);
    box.querySelector('.lightbox-prev').addEventListener('click', () => showGalleryPhoto(galleryLightboxIndex - 1));
    box.querySelector('.lightbox-next').addEventListener('click', () => showGalleryPhoto(galleryLightboxIndex + 1));
    document.addEventListener('keydown', event => {
        if (box.classList.contains('hidden')) return;
        if (event.key === 'Escape') closeGalleryPhoto();
        if (event.key === 'ArrowLeft') showGalleryPhoto(galleryLightboxIndex - 1);
        if (event.key === 'ArrowRight') showGalleryPhoto(galleryLightboxIndex + 1);
    });
    document.body.appendChild(box);
    return box;
}

function openGalleryPhoto(index) {
    getGalleryLightbox().classList.remove('hidden');
    document.body.classList.add('lightbox-open');
    showGalleryPhoto(index);
}

async function showGalleryPhoto(index) {
    if (index < 0 || index >= galleryVisible.length) return;
    galleryLightboxIndex = index;
    const box = getGalleryLightbox();
    const image = box.querySelector('.lightbox-image');
    const status = box.querySelector('.lightbox-status');
    const photo = galleryVisible[index];

    image.classList.add('hidden');
    status.textContent = 'Загрузка…';
    status.classList.remove('hidden');
    box.querySelector('.lightbox-caption').textContent = photo.caption || '';
    box.querySelector('.lightbox-prev').disabled = index === 0;
    box.querySelector('.lightbox-next').disabled = index === galleryVisible.length - 1;
    if (galleryLightboxUrl) {
        URL.revokeObjectURL(galleryLightboxUrl);
        galleryLightboxUrl = '';
    }

    try {
        const url = await window.BuhloSupabase.getStorageBlobUrl(photo.path);
        if (galleryLightboxIndex !== index || box.classList.contains('hidden')) {
            URL.revokeObjectURL(url);
            return;
        }
        galleryLightboxUrl = url;
        image.src = url;
        image.alt = photo.caption || 'Фото встреч';
        image.classList.remove('hidden');
        status.classList.add('hidden');
    } catch (error) {
        if (galleryLightboxIndex === index) status.textContent = 'Не удалось загрузить фото.';
    }
}

function closeGalleryPhoto() {
    const box = document.getElementById('gallery-lightbox');
    if (!box) return;
    box.classList.add('hidden');
    document.body.classList.remove('lightbox-open');
    galleryLightboxIndex = -1;
    if (galleryLightboxUrl) {
        URL.revokeObjectURL(galleryLightboxUrl);
        galleryLightboxUrl = '';
    }
    box.querySelector('.lightbox-image').removeAttribute('src');
}
async function loadBirthdays() {
    if (window.BuhloSupabase?.configured) {
        try {
            const remoteBirthdays = await window.BuhloSupabase.getBirthdays();
            appBirthdays = remoteBirthdays;
            localStorage.setItem(BIRTHDAYS_KEY, JSON.stringify(appBirthdays));
            renderBirthdays();
            renderUpcomingHighlights();
            celebrateBirthdayIfToday();
            return;
        } catch (error) {
            console.warn('Supabase birthdays unavailable; using browser cache:', error.message);
        }
    }

    try {
        const saved = localStorage.getItem(BIRTHDAYS_KEY);
        appBirthdays = saved ? JSON.parse(saved) : [];
    } catch (cacheError) {
        appBirthdays = [];
        console.warn('Browser birthday cache is invalid:', cacheError.message);
    }
    renderBirthdays();
    renderUpcomingHighlights();
    celebrateBirthdayIfToday();
}

function celebrateBirthdayIfToday() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const now = new Date();
    const today = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const hasBirthday = appBirthdays.some(birthday =>
        typeof birthday.date === 'string' && birthday.date.slice(5) === today
    );
    if (!hasBirthday || document.querySelector('.birthday-celebration')) return;

    const colors = ['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'];
    const celebration = document.createElement('div');
    celebration.className = 'birthday-celebration';
    celebration.setAttribute('aria-hidden', 'true');

    for (let index = 0; index < 24; index++) {
        const particle = document.createElement('span');
        const isRibbon = index % 3 === 0;
        const sway = `${Math.round(Math.random() * 120 - 60)}px`;
        particle.className = isRibbon ? 'birthday-particle birthday-ribbon' : 'birthday-particle birthday-balloon';
        particle.style.left = `${Math.random() * 96 + 2}%`;
        particle.style.setProperty('--fall-duration', `${5.5 + Math.random() * 2}s`);
        particle.style.setProperty('--fall-delay', `${Math.random() * 1.2}s`);
        particle.style.setProperty('--sway', sway);
        particle.style.setProperty('--spin', `${Math.round(Math.random() * 180 - 90)}deg`);
        particle.style.setProperty('--particle-color', colors[index % colors.length]);
        celebration.appendChild(particle);
    }

    document.body.appendChild(celebration);
    window.setTimeout(() => celebration.remove(), 10000);
}

function loadHolidays() {
    const useCache = () => {
        try {
            const saved = localStorage.getItem(HOLIDAYS_KEY);
            appHolidays = saved ? JSON.parse(saved) : [];
        } catch (e) {
            appHolidays = [];
        }
        renderUpcomingHighlights();
    };
    const load = async () => {
        if (window.BuhloSupabase?.configured) {
            try {
                const remoteHolidays = await window.BuhloSupabase.getHolidays();
                appHolidays = remoteHolidays;
                localStorage.setItem(HOLIDAYS_KEY, JSON.stringify(appHolidays));
                renderUpcomingHighlights();
                return;
            } catch (error) {
                console.warn('Supabase holidays unavailable; using browser cache:', error.message);
            }
        }

        useCache();
    };
    load();
}

function getNextAnnualDate(monthDay, from = new Date()) {
    const [month, day] = monthDay.split('-').map(Number);
    let date = new Date(from.getFullYear(), month - 1, day);
    date.setHours(0, 0, 0, 0);
    const today = new Date(from);
    today.setHours(0, 0, 0, 0);
    if (date < today) date = new Date(from.getFullYear() + 1, month - 1, day);
    return date;
}

function daysBetween(from, to) {
    return Math.round((to - from) / (1000 * 60 * 60 * 24));
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function getHttpUrl(value) {
    try {
        const url = new URL(String(value || '').trim());
        return ['http:', 'https:'].includes(url.protocol) && url.hostname ? url : null;
    } catch {
        return null;
    }
}

function renderEventLocation(location, link, label) {
    const value = String(location || '').trim();
    const url = getHttpUrl(link) || (!link ? getHttpUrl(value) : null);
    if (!url) return escapeHtml(value);
    const linkLabel = String(label || '').trim() || 'Открыть на карте';
    return `${link && value ? `${escapeHtml(value)} · ` : ''}<a class="event-location-link" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkLabel)}</a>`;
}

function renderEventLink(value, label) {
    const url = getHttpUrl(value);
    if (!url) return '';
    const linkLabel = String(label || '').trim() || 'Открыть событие';
    return `<a class="event-location-link" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(linkLabel)}</a>`;
}

function getNextBirthday() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return appBirthdays
        .map(bd => ({ ...bd, nextDate: getNextAnnualDate(bd.date.slice(5), today) }))
        .sort((a, b) => a.nextDate - b.nextDate)[0];
}

 function getUpcomingHoliday() {
   const today = new Date();
   today.setHours(0, 0, 0, 0);
   return appHolidays
       .map(holiday => ({ ...holiday, nextDate: getNextAnnualDate(holiday.date, today) }))
       .map(holiday => ({ ...holiday, days: daysBetween(today, holiday.nextDate) }))
       .filter(holiday => holiday.days >= 0 && holiday.days <= (holiday.event_type === 'moto' ? 14 : 3))
       .sort((a, b) => a.nextDate - b.nextDate)[0];
}


function renderUpcomingHighlights() {
    const container = document.getElementById('upcoming-highlights');
    if (!container) return;

    const birthday = getNextBirthday();
    const holiday = getUpcomingHoliday();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const upcomingEvents = getVisibleEvents(today)
        .map(event => ({ ...event, eventDate: new Date(`${event.date}T00:00:00`) }))
        .filter(event => !Number.isNaN(event.eventDate.getTime()) && event.eventDate >= today)
        .sort((a, b) => a.eventDate - b.eventDate);

    const items = [];
    if (birthday) {
        const birthdayDateString = birthday.nextDate.toLocaleDateString('sv');
            items.push(`<div class="highlight-item"><span>🎂 Ближайший день рождения</span><strong>${formatDate(birthdayDateString)} — ${escapeHtml(birthday.name)}</strong></div>`);
    }
     // ИСПРАВЛЕНО: здесь тоже убран баг со сдвигом даты праздника
    if (holiday) {
        const holidayDateString = holiday.nextDate.toLocaleDateString('sv');
        const when = holiday.days === 0 ? 'сегодня' : `через ${holiday.days} дн.`;
        items.push(`<div class="highlight-item"><span>🎉 Ближайший праздник (${when})</span><strong>${escapeHtml(holiday.name)} — ${formatDate(holidayDateString)}</strong></div>`);
    }
    if (upcomingEvents[0]) {
        items.push(`<div class="highlight-item"><span>📅 Ближайшее событие</span><strong>${escapeHtml(upcomingEvents[0].title)} — ${formatDate(upcomingEvents[0].date)}</strong></div>`);
    }
    container.innerHTML = items.length ? items.join('') : '<p class="muted-message">Ближайших событий пока нет.</p>';
}

function renderBirthdays() {
    const bdaysSection = document.getElementById('bdays-sec');
    if (!bdaysSection) return;

    if (!appBirthdays.length) {
        bdaysSection.innerHTML = '<h2>Дни Рождения</h2><p>Дни рождения не добавлены.</p>';
        return;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const sorted = appBirthdays
        .map(bd => ({ ...bd, nextDate: getNextAnnualDate(bd.date.slice(5), today) }))
        .sort((a, b) => a.nextDate - b.nextDate);

    const renderItem = bd => {
        const dayMonth = new Date(bd.date + 'T00:00:00').toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
        return `<li class="birthday-item">🎉 ${dayMonth} — ${escapeHtml(bd.name)}</li>`;
    };

    const firstFour = sorted.slice(0, 4).map(renderItem).join('');
    const remaining = sorted.slice(4).map(renderItem).join('');
    let html = '<h2>Дни Рождения</h2><ul class="birthday-list birthday-list-short">' + firstFour + '</ul>';
    if (remaining) {
        html += `<details class="birthday-more"><summary>Показать остальные (${sorted.length - 4})</summary><ul class="birthday-list">${remaining}</ul></details>`;
    }
    bdaysSection.innerHTML = html;
}

function formatDate(dateString) {
    if (!dateString) return 'Дата не указана';
    const date = dateString instanceof Date ? dateString : new Date(dateString + 'T12:00:00');
    if (Number.isNaN(date.getTime())) return String(dateString);
    return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function renderEvents() {
    const eventsList = document.getElementById('events-list');
    if (!eventsList) return;

    const visibleEvents = getVisibleEvents();
    if (!visibleEvents.length) {
        eventsList.innerHTML = '<p>События пока не добавлены.</p>';
        renderUpcomingHighlights();
        return;
    }

    eventsList.innerHTML = visibleEvents.map((event, index) => {
        const participants = Array.isArray(event.participants) ? event.participants : [];
        const registered = hasUserRegistered(event.id);
        const eventLink = renderEventLink(event.event_link, event.event_link_label);
        return `
            ${index > 0 ? '<div class="section-divider"></div>' : ''}
            <article class="event-card" data-id="${event.id}">
                <div class="event-header">
                    <div>
                        <span class="event-date">${formatDate(event.date)}</span>
                        <h3>${escapeHtml(event.title)}</h3>
                    </div>
                </div>
                <p>📋 ${escapeHtml(event.description || 'Описание события скоро появится.')}</p>
                <div class="event-meta">
                    <span>🕒 ${escapeHtml(event.time || 'Время не указано')}</span><br>
                    <span>📍 ${renderEventLocation(event.location || (event.location_link ? '' : 'Место не указано'), event.location_link, event.location_link_label)}</span><br>
                    ${eventLink ? `<span>🔗 ${eventLink}</span><br>` : ''}
                    <span  class="event-badge">✍️ ${participants.length} из ${event.maxParticipants || 50}</span>
                </div>
                <div class="event-actions">
                    <button type="button" class="secondary-btn" onclick="showRegistrationForm(${event.id})">Записаться</button>
                </div>
                ${registered ? '<div class="registered-badge">Вы уже записаны</div>' : ''}
                <div class="registration-form hidden" id="form-${event.id}">
                    <input type="text" id="reg-name-${event.id}" placeholder="Ваше имя*" value="${escapeHtml(hubMemberName)}" />
                    <input type="text" id="reg-contact-${event.id}" placeholder="Telegram / телефон" />
                    <textarea id="reg-notes-${event.id}" placeholder="Комментарий"></textarea>
                    <button type="button" onclick="submitRegistration(${event.id})">Подтвердить запись</button>
                </div>
                <details class="participants-more">
                    <summary>Записались (${participants.length})</summary>
                    <div class="participants-list">
                        ${participants.map(person => `<div class="participant-pill"><span class="participant-name">${escapeHtml(person.name)}</span>${person.notes ? `<span class="participant-note">${escapeHtml(person.notes)}</span>` : ''}</div>`).join('') || '<div class="participant-pill">Пока никого</div>'}
                    </div>
                </details>
            </article>
        `;
    }).join('');
    renderUpcomingHighlights();
}

function showRegistrationForm(eventId) {
    if (!requireMemberLoginForRegistration()) return;
    const form = document.getElementById(`form-${eventId}`);
    if (!form) return;
    const nameInput = document.getElementById(`reg-name-${eventId}`);
    if (nameInput) {
        nameInput.value = hubMemberName;
        nameInput.readOnly = true;
        nameInput.placeholder = hubMemberName ? 'Имя из вашего аккаунта' : 'Укажите имя в аккаунте';
    }
    form.classList.toggle('hidden');
}

function hasUserRegistered(eventId) {
    const userId = window.BuhloSupabase?.authUser?.id;
    if (!userId) return false;
    const registrations = getRegistrationMap(REGISTRATIONS_KEY);
    return typeof registrations[`${userId}:${eventId}`]?.key === 'string';
}

function getRegistrationKey(eventId) {
    const keys = getRegistrationMap('buhlo_registration_keys');
    const userId = window.BuhloSupabase?.authUser?.id;
    if (!userId) {
        throw new Error('Войдите в аккаунт, чтобы записаться на событие.');
    }
    const key = `${userId}:${eventId}`;
    if (typeof keys[key] === 'string' &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(keys[key])) {
        return keys[key];
    }
    if (!window.crypto?.randomUUID) {
        throw new Error('В этом браузере невозможно безопасно создать ключ регистрации.');
    }
    keys[key] = window.crypto.randomUUID();
    localStorage.setItem('buhlo_registration_keys', JSON.stringify(keys));
    return keys[key];
}

async function submitRegistration(eventId) {
    if (!requireMemberLoginForRegistration()) return;
    const accountName = hubMemberName.trim();
    const contact = document.getElementById(`reg-contact-${eventId}`)?.value.trim();
    const notes = document.getElementById(`reg-notes-${eventId}`)?.value.trim();

    if (!accountName) {
        alert('В профиле аккаунта не указано имя. Обновите имя в личном кабинете и попробуйте снова.');
        return;
    }

    if (hasUserRegistered(eventId)) {
        alert('Вы уже записаны на это событие.');
        return;
    }

    const button = document.querySelector(`#form-${eventId} button`);
    if (button) button.disabled = true;
    let savedToSupabase = false;
    try {
        if (!window.BuhloSupabase?.configured) {
            throw new Error('Регистрация временно недоступна: Supabase не настроен.');
        }
        const registrationKey = getRegistrationKey(eventId);
        await window.BuhloSupabase.submitRegistration(eventId, registrationKey, accountName, contact, notes);
        savedToSupabase = true;
        const registrations = getRegistrationMap(REGISTRATIONS_KEY);
        registrations[`${window.BuhloSupabase.authUser.id}:${eventId}`] = { key: registrationKey };
        localStorage.setItem(REGISTRATIONS_KEY, JSON.stringify(registrations));

        await loadEvents();
        alert('Вы записаны на событие!');
    } catch (error) {
        alert(savedToSupabase
            ? `Запись создана в Supabase, но не удалось обновить данные этого браузера: ${error.message}`
            : `Не удалось зарегистрироваться: ${error.message}`);
    } finally {
        if (button) button.disabled = false;
    }
}
