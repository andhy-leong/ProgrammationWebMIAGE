import { Routes } from '@angular/router';
import { authGuard } from './shared/guards/auth.guard';
import { LoginPageComponent } from './components/login-page/login-page';
import { ProfilePageComponent } from './components/profile-page/profile-page';
import { RegisterPageComponent } from './components/register-page/register-page';
import { TracksPageComponent } from './components/tracks-page/tracks-page';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'tracks' },
  { path: 'login', component: LoginPageComponent },
  { path: 'register', component: RegisterPageComponent },
  { path: 'profile', component: ProfilePageComponent, canActivate: [authGuard] },
  { path: 'tracks', component: TracksPageComponent, canActivate: [authGuard] },
  // Hub public : chargé seulement quand on l'ouvre
  {
    path: 'hub',
    loadComponent: () => import('./components/hub-page/hub-page').then((m) => m.HubPageComponent),
    canActivate: [authGuard],
  },
  // Historique « Écoutés récemment » : chargé seulement quand on l'ouvre
  {
    path: 'history',
    loadComponent: () => import('./components/history-page/history-page').then((m) => m.HistoryPageComponent),
    canActivate: [authGuard],
  },
  // Mixeur de deux musiques : chargé seulement quand on l'ouvre
  {
    path: 'mix',
    loadComponent: () => import('./components/track-mixer-page/track-mixer-page').then((m) => m.TrackMixerPageComponent),
    canActivate: [authGuard],
  },
  { path: '**', redirectTo: 'tracks' },
];
