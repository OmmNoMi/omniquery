<template>
  <div
    ref="cardRef"
    data-question-card
    tabindex="-1"
    role="region"
    :aria-label="questionLabel"
    @click="onCardClick"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
    @keydown.esc="onCardEscape"
    @keydown="onCardKeydown"
    @touchstart="onTouchStart"
    @touchmove="onTouchMove"
    @touchend="onTouchEnd"
    @touchcancel="onTouchCancel"
    @contextmenu.prevent="openConfigModal"
    :class="[
      'p-4 sm:p-5 rounded-2xl border transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-3 cursor-default',
      notApplicable
        ? 'bg-slate-50/70 dark:bg-slate-900/60 border-dashed border-slate-300 dark:border-slate-700 opacity-75'
        : errorMessage
          ? 'bg-rose-50/30 dark:bg-rose-950/20 border-rose-300 dark:border-rose-700 border-l-4 border-l-rose-500 shadow-xs ring-1 ring-rose-500/20'
          : isFocused
            ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 border-l-4 border-l-emerald-600 dark:border-l-emerald-500 shadow-md ring-1 ring-emerald-500/10'
            : isCompleted
              ? 'bg-[#edf3ef] dark:bg-[#18251f] border-[#d2dfd6] dark:border-[#27382e] shadow-2xs'
              : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 shadow-2xs hover:border-slate-300 dark:hover:border-slate-700'
    ]"
  >
    <ParentGridCard :grid="parentQuestion" />

    <!-- Question Header -->
    <div class="mb-2 flex items-start justify-between gap-2">
      <div class="flex items-start gap-2.5 min-w-0 flex-1">
        <!-- Question Number Badge -->
        <span
          v-if="parsedQuestionMeta.number"
          class="px-2 py-0.5 rounded-md text-xs font-mono font-bold shrink-0 mt-0.5 border border-slate-200 dark:border-slate-700 bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 shadow-2xs inline-flex items-center"
        >
          <span>{{ parsedQuestionMeta.number }}</span>
        </span>

        <label
          :id="'q_label_' + question.question_code"
          :for="'q_input_' + question.question_code"
          class="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-snug cursor-pointer"
        >
          {{ parsedQuestionMeta.text }}
          <span v-if="question.is_mandatory" class="text-rose-500 font-extrabold ml-0.5" aria-hidden="true">*</span>
        </label>
      </div>
    </div>

    <!-- Description / Subtitle -->
    <p
      v-if="questionDescription"
      :id="'q_desc_' + question.question_code"
      class="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-3"
    >
      {{ questionDescription }}
    </p>

    <!-- Controls based on Field Type / Variant -->
    <div :class="['mt-2', notApplicable ? 'pointer-events-none opacity-60 select-none' : '']">
      <!-- 2. Range / Slider Control (Years, Scales, Ratings) -->
      <FRangeSlider
        v-if="isRangeControl"
        :id="'q_input_' + question.question_code"
        :modelValue="modelValue"
        :min="rangeMin"
        :max="rangeMax"
        :step="rangeStep"
        :unit="rangeUnit"
        :format="rangeFormat"
        :ariaLabel="questionLabel"
        :ariaRequired="Boolean(question.is_mandatory)"
        :ariaDescribedby="questionDescription ? 'q_desc_' + question.question_code : undefined"
        @update:modelValue="onControlInput"
      />

      <!-- 3. Rating Control -->
      <FRating
        v-else-if="isRatingControl"
        :id="'q_input_' + question.question_code"
        :modelValue="Number(modelValue) || 0"
        :maxStars="question.rating_max || 5"
        :ariaLabel="questionLabel"
        :ariaRequired="Boolean(question.is_mandatory)"
        @update:modelValue="onControlInput"
      />

      <!-- 4. Currency Control -->
      <FCurrencyInput
        v-else-if="isCurrencyControl"
        :id="'q_input_' + question.question_code"
        :modelValue="modelValue"
        :ariaLabel="questionLabel"
        :ariaDescribedby="questionDescription ? 'q_desc_' + question.question_code : undefined"
        @update:modelValue="onControlInput"
        @enter="onInputEnter"
        @esc="focusCard"
      />

      <!-- 5. Choice Options: Direct Grid or Dropdown -->
      <div v-else-if="isChoiceControl">
        <!-- a dependent question (Block under District) says what it waits on -->
        <p
          v-if="choicesWait"
          data-choices-wait
          class="flex items-start gap-2 rounded-lg border border-dashed border-outline-gray-2 bg-surface-gray-1 px-3 py-3 text-sm text-ink-gray-7"
        >
          <Info class="mt-0.5 size-4 shrink-0 text-ink-gray-5" aria-hidden="true" />
          <span>{{ choicesWait }}</span>
        </p>

        <!-- 5A. Searchable Combobox Dropdown -->
        <FCombobox
          v-else-if="effectiveMode === 'combobox'"
          :modelValue="modelValue"
          :options="normalizedOptions"
          :multiple="isMultiSelect"
          @update:modelValue="onComboboxUpdate"
        />

        <!-- 5B. Interactive Option Grid with Quick Search & Explicit Checkbox vs Radio Distinction -->
        <div v-else>
          <!-- Quick Search Bar above button cards (when options > 7) -->
          <div v-if="normalizedOptions.length > 7" class="relative mb-3">
            <!-- the same search box as the survey catalog's -->
            <TextInput
              ref="searchInputRef"
              data-search-input
              type="text"
              size="lg"
              variant="outline"
              v-model="gridSearchQuery"
              :placeholder="__('Search options...')"
              :aria-label="__('Search options')"
              @keydown.esc.prevent.stop="onSearchInputEsc"
              @keydown.enter.prevent="onSearchInputEnter"
              enterkeyhint="search"
              @keydown.down.prevent="focusFirstOption"
            >
              <template #prefix>
                <Search class="w-4 h-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              </template>
              <!-- always passed: TextInput pads for a suffix only if the slot is there on first render -->
              <template #suffix>
                <Button v-if="gridSearchQuery" variant="ghost" :label="__('Clear search')" :title="__('Clear search')" @mousedown.prevent @click="onClearSearch">
                  <template #icon><X class="w-4 h-4" aria-hidden="true" /></template>
                </Button>
              </template>
            </TextInput>
            <!-- Filter summary if search is active -->
            <div v-if="gridSearchQuery" class="mt-1 px-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              <span>{{ __('Showing') }} {{ displayedGridOptions.length }} {{ __('of') }} {{ normalizedOptions.length }}</span>
            </div>
          </div>

          <!-- a group (multi-select) cannot take aria-required, so it is described as Required (#19) -->
          <span v-if="isMultiSelect && question.is_mandatory" :id="'q_req_' + question.question_code" class="sr-only">{{ __('Required') }}</span>
          <div
            class="grid gap-2.5"
            :class="displayedGridOptions.length === 2 ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'"
            :role="isMultiSelect ? 'group' : 'radiogroup'"
            :aria-labelledby="'q_label_' + question.question_code"
            v-bind="choiceGroupAttrs"
            @keydown="onGridKeydown"
          >
            <Button
              v-for="(option, index) in displayedGridOptions"
              :key="option.value"
              :ref="(el) => { if (el) optionButtonRefs[index] = el; }"
              :role="isMultiSelect ? 'checkbox' : 'radio'"
              :aria-checked="isOptionSelected(option.value)"
              :tabindex="getOptionTabindex(index)"
              @click="onOptionClick(option.value)"
              @focus="activeOptionIndex = index"
              @keydown.enter.prevent="onOptionEnter"
              @keydown.space.prevent="onOptionSpace(option.value)"
              @keydown="onOptionKeydown($event, index)"
              v-bind="choiceButtonProps(isOptionSelected(option.value))"
              class="w-full !h-auto !justify-start text-left px-3 py-3 sm:px-3.5 sm:py-3.5 rounded-xl gap-3 group active:scale-[0.98] shadow-2xs"
            >
              <!-- Left: Shape Indicator with Keyboard Hint (1, 2, 3...) INSIDE. In Button's prefix slot:
                   its default slot is a truncating span, which would stack the indicator above the text -->
              <template #prefix>
              <!-- Multi-select: Square with hint/check -->
              <span
                v-if="isMultiSelect"
                :class="[
                  'w-6 h-6 rounded-[4px] border-2 flex items-center justify-center text-[11px] font-mono font-bold transition shrink-0',
                  isOptionSelected(option.value)
                    ? 'border-current'
                    : 'bg-white dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 group-hover:border-emerald-400 group-hover:text-emerald-600'
                ]"
              >
                <Check v-if="isOptionSelected(option.value)" class="w-3.5 h-3.5" />
                <span v-else>{{ index + 1 }}</span>
              </span>

              <!-- Single-select: Circle with hint/dot -->
              <span
                v-else
                :class="[
                  'w-6 h-6 rounded-full border-2 flex items-center justify-center text-[11px] font-mono font-bold transition shrink-0',
                  isOptionSelected(option.value)
                    ? 'border-current'
                    : 'bg-white dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 group-hover:border-emerald-400 group-hover:text-emerald-600'
                ]"
              >
                <span v-if="isOptionSelected(option.value)" class="w-2.5 h-2.5 rounded-full bg-current"></span>
                <span v-else>{{ index + 1 }}</span>
              </span>
              </template>

              <!-- Option Text & Description: wraps (whitespace-normal undoes the slot's truncate) -->
              <div class="min-w-0 whitespace-normal">
                <span class="text-sm sm:text-base font-bold leading-snug block">
                  {{ option.label }}
                </span>
                <span v-if="option.description" class="text-xs opacity-80 block mt-0.5 font-normal">
                  {{ option.description }}
                </span>
              </div>
            </Button>

            <!-- Empty search result fallback -->
            <div v-if="displayedGridOptions.length === 0" class="col-span-full py-6 text-center text-xs text-slate-400">
              {{ __('No matching options found') }}
            </div>
          </div>
        </div>
      </div>

      <!-- 6. Year Selector -->
      <div v-else-if="isYearControl" class="flex flex-wrap gap-2">
        <Button
          v-for="year in yearOptions"
          :key="year"
          v-bind="choiceButtonProps(modelValue === year)"
          size="md"
          :aria-pressed="modelValue === year"
          @click="$emit('update:modelValue', year)"
        >
          {{ year }}
        </Button>
      </div>

      <!-- 7. Location -->
      <div v-else-if="isLocationControl" class="flex flex-col gap-2">
        <!-- frappe-ui's Alert is the live region (role="alert"); Retry GPS below asks again -->
        <Alert v-if="gpsAlert" theme="red" :title="gpsAlert.title" :description="gpsAlert.description" :dismissable="false" />
        <div role="status">
          <p v-if="hasFix" class="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200">
            <Check class="size-4 shrink-0" aria-hidden="true" />
            <span>{{ __('Location captured') }}: {{ formatFix(modelValue) }}</span>
          </p>
        </div>
        <!-- not :loading, which disables the button and drops the surveyor's focus -->
        <Button
          v-bind="primaryButtonProps"
          size="lg"
          :iconLeft="MapPin"
          :label="locationLabel"
          :aria-disabled="gpsLocating || undefined"
          @click="gpsLocating || $emit('capture-gps')"
        />
      </div>

      <!-- 8. Number Input -->
      <TextInput
        v-else-if="isNumberControl"
        :id="'q_input_' + question.question_code"
        type="number"
        :step="isWholeNumberControl ? undefined : 'any'"
        :modelValue="modelValue"
        :aria-label="questionLabel"
        :aria-describedby="questionDescription ? 'q_desc_' + question.question_code : undefined"
        :aria-invalid="Boolean(errorMessage)"
        :aria-errormessage="errorMessage ? 'q_err_' + question.question_code : undefined"
        @update:modelValue="(val) => $emit('update:modelValue', val)"
        @keydown.enter="onInputEnter"
        enterkeyhint="next"
        :placeholder="__('Enter value')"
        size="lg"
        variant="outline"
        class="w-full"
      />

      <!-- 9. Date or Time Input -->
      <TextInput
        v-else-if="isDateControl || isTimeControl"
        :id="'q_input_' + question.question_code"
        :type="isTimeControl ? 'time' : 'date'"
        :modelValue="modelValue"
        :aria-label="questionLabel"
        :aria-describedby="questionDescription ? 'q_desc_' + question.question_code : undefined"
        :aria-invalid="Boolean(errorMessage)"
        :aria-errormessage="errorMessage ? 'q_err_' + question.question_code : undefined"
        @update:modelValue="(val) => $emit('update:modelValue', val)"
        @keydown.enter="onInputEnter"
        enterkeyhint="next"
        size="lg"
        variant="outline"
        class="w-full"
      />

      <!-- 10. Long Text: Enter starts a new line, so it does not move to the next question -->
      <Textarea
        v-else-if="isLongTextControl"
        :id="'q_input_' + question.question_code"
        :modelValue="String(modelValue ?? '')"
        :aria-label="questionLabel"
        :aria-describedby="questionDescription ? 'q_desc_' + question.question_code : undefined"
        :aria-invalid="Boolean(errorMessage)"
        :aria-errormessage="errorMessage ? 'q_err_' + question.question_code : undefined"
        @update:modelValue="(val) => $emit('update:modelValue', val)"
        :placeholder="__('Enter value')"
        :rows="4"
        size="lg"
        variant="outline"
      />

      <!-- 11. Default Text Input; a Phone question (#22) brings up the phone keypad, and the section
           check, not each keystroke, says whether it is a 10-digit number -->
      <TextInput
        v-else
        :id="'q_input_' + question.question_code"
        :type="isPhoneControl ? 'tel' : 'text'"
        :inputmode="isPhoneControl ? 'tel' : undefined"
        :modelValue="modelValue"
        :aria-label="questionLabel"
        :aria-describedby="questionDescription ? 'q_desc_' + question.question_code : undefined"
        :aria-invalid="Boolean(errorMessage)"
        :aria-errormessage="errorMessage ? 'q_err_' + question.question_code : undefined"
        @update:modelValue="(val) => $emit('update:modelValue', val)"
        @keydown.enter="onInputEnter"
        enterkeyhint="next"
        :placeholder="isPhoneControl ? __('Enter 10-digit mobile number') : __('Enter value')"
        size="lg"
        variant="outline"
        class="w-full"
      />
    </div>

    <!-- Validation Error -->
    <p
      v-if="errorMessage"
      :id="'q_err_' + question.question_code"
      role="alert"
      class="mt-2 text-xs font-semibold text-rose-600"
    >
      {{ shownError }}
    </p>

    <!-- Card Footer: Status Badge (Right). While the surveyor types, the badge is hidden but keeps its
         room: a row that came on leaving the field pushed the next card down under the finger, and
         the tap that left the field was lost. -->
    <div v-if="cardStatus === 'not-applicable' || cardStatus === 'answered'" class="flex items-center justify-end mt-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
      <!-- Status Badge (Bottom-Right) -->
      <div class="min-h-[22px] flex items-center">
        <!-- Not Applicable Badge -->
        <span
          v-if="cardStatus === 'not-applicable'"
          class="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700 px-2.5 py-0.5 rounded-full"
          :title="__('Skipped due to condition on another question')"
        >
          <Ban class="w-3.5 h-3.5" />
          <span>{{ __('Not Applicable') }}</span>
        </span>

        <!-- Answered Badge -->
        <span
          v-else
          :class="{ invisible: isInputFocused }"
          class="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/70 dark:border-emerald-800/50 px-2.5 py-0.5 rounded-full"
        >
          <Check class="w-3.5 h-3.5" />
          <span>{{ __('Answered') }}</span>
        </span>
      </div>
    </div>

    <!-- frappe-ui Dialog: focus trap, focus return, scroll lock and topmost-only Escape -->
    <Dialog v-model="showConfigModal" :options="{ title: __('Question Settings'), size: 'md' }">
      <template #body-content>
      <div class="space-y-4">
        <DialogDescription as="p" class="text-xs text-slate-500 dark:text-slate-400 truncate">
          {{ question.question_code }} · {{ question.is_mandatory ? __('Mandatory') : __('Optional') }}
        </DialogDescription>
        <!-- Question Title & Description -->
        <div>
          <h3 class="text-base sm:text-lg font-black text-slate-900 dark:text-white leading-snug">
            {{ questionLabel }}
          </h3>
          <p
            v-if="questionDescription"
            class="mt-2 text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200/60 dark:border-slate-800 leading-relaxed flex items-start gap-1.5"
          >
            <Info class="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            <span>{{ questionDescription }}</span>
          </p>
        </div>

        <!-- Display Format Switcher (Choice Control) -->
        <div v-if="isChoiceControl && !isSwitchControl" class="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200/70 dark:border-slate-700/60 space-y-2.5">
          <div class="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div class="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Smartphone class="w-3.5 h-3.5 text-slate-500" />
                <span :id="`q_cfg_${question.question_code}_display_style`">{{ __('Display Style') }}</span>
              </div>
              <div class="text-[11px] text-slate-500 dark:text-slate-400">
                {{ __('Choose how options appear on your screen') }}
              </div>
            </div>
            <span class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/60 px-2.5 py-0.5 rounded-full">
              {{ __('Default:') }} {{ templateDefaultModeLabel }}
            </span>
          </div>
          <TabButtons
            :aria-labelledby="`q_cfg_${question.question_code}_display_style`"
            :buttons="[
              { label: __('Button Grid'), value: 'grid', icon: LayoutGrid },
              { label: __('Dropdown'), value: 'combobox', icon: ChevronDown },
            ]"
            :modelValue="effectiveMode"
            @update:modelValue="setDisplayMode"
          />
        </div>

        <!-- Range Format Switcher (Buttons vs Slider) -->
        <div v-if="isRangeControl" class="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200/70 dark:border-slate-700/60 space-y-2">
          <div>
            <div class="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Sliders class="w-3.5 h-3.5 text-slate-500" />
              <span :id="`q_cfg_${question.question_code}_range_format`">{{ __('Range Presentation') }}</span>
            </div>
            <div class="text-[11px] text-slate-500 dark:text-slate-400">
              {{ __('Choose between discrete button pills or draggable bar') }}
            </div>
          </div>
          <TabButtons
            :aria-labelledby="`q_cfg_${question.question_code}_range_format`"
            :buttons="[
              { label: __('Button Pills'), value: 'buttons', icon: CircleDot },
              { label: __('Slider Bar'), value: 'slider', icon: Sliders },
            ]"
            :modelValue="rangeFormat"
            @update:modelValue="setRangeFormat"
          />
        </div>

        <!-- Technical Question Specifications -->
        <div class="rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden divide-y divide-slate-200/60 dark:divide-slate-800 text-xs">
          <div class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="9" y1="9" x2="15" y2="9"></line><line x1="9" y1="13" x2="15" y2="13"></line><line x1="9" y1="17" x2="13" y2="17"></line></svg>
              {{ __('Field Type') }}
            </span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ formatFieldType() }}
            </span>
          </div>
          <div v-if="normalizedOptions.length" class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line></svg>
              {{ __('Options Count') }}
            </span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ normalizedOptions.length }} {{ __('choices') }}
            </span>
          </div>
          <div v-if="validationRuleSummary" class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
              {{ __('Rules') }}
            </span>
            <span class="font-bold text-slate-900 dark:text-white">
              {{ validationRuleSummary }}
            </span>
          </div>
          <div v-if="dependencySummary" class="flex items-center justify-between px-3.5 py-2.5">
            <span class="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1.5">
              <svg class="w-3.5 h-3.5 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
              {{ __('Depends On') }}
            </span>
            <span class="font-bold text-amber-700 dark:text-amber-400 truncate max-w-[200px]">
              {{ dependencySummary }}
            </span>
          </div>
        </div>
      </div>
      </template>

      <template #actions>
        <div class="w-full flex items-center justify-between">
          <span class="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-medium">
            <svg class="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" fill="currentColor" viewBox="0 0 20 20">
              <path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"/>
            </svg>
            {{ __('Saved on your device') }}
          </span>
          <Button variant="solid" :label="__('Done')" @click="showConfigModal = false" />
        </div>
      </template>
    </Dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from "vue";
import { Alert, Button, Dialog, TabButtons, Textarea, TextInput } from "frappe-ui";
import { DialogDescription } from "reka-ui";
import {
  X,
  Check,
  MapPin,
  Search,
  Ban,
  Info,
  Smartphone,
  LayoutGrid,
  ChevronDown,
  Sliders,
  CircleDot,
} from "lucide-vue-next";
import { useTranslation } from "../../composables/useTranslation";
import { useCardEscape } from "../../composables/useCardEscape";
import { useRevealInPage } from "../../composables/useRevealInPage";
import FRating from "../common/FRating.vue";
import FCurrencyInput from "../common/FCurrencyInput.vue";
import FCombobox from "../common/FCombobox.vue";
import FRangeSlider from "../common/FRangeSlider.vue";
import ParentGridCard from "./ParentGridCard.vue";
import { choiceButtonProps } from "../../utils/choiceButton";
import { primaryButtonProps } from "../../utils/brandButton";
import { formatFix, isFix, isLocationQuestion } from "../../utils/location";
import { choiceGroupState } from "../../utils/choiceGroup";
import { choiceOptions, choicesWaitMessage, hasOptions } from "../../utils/cascadingOptions";
import { isPhoneQuestion } from "../../utils/phone";
import { errorText } from "../../utils/requiredMessage";
import { splitQuestionNumber } from "../../utils/questionLayout";

const props = defineProps({
  question: {
    type: Object,
    required: true,
  },
  modelValue: {
    type: [String, Number, Boolean, Object, Array],
    default: "",
  },
  errorMessage: {
    type: String,
    default: "",
  },
  notApplicable: {
    type: Boolean,
    default: false,
  },
  // the answer to the question named by depends_on_field, which picks this question's choices (#24)
  parentValue: {
    type: [String, Number, Boolean, Array],
    default: undefined,
  },
  // the question named by depends_on_field (District for Block), from dependsOnQuestion
  dependsOn: {
    type: Object,
    default: null,
  },
  // { title, description } when the last location request failed (#27)
  gpsAlert: {
    type: Object,
    default: null,
  },
  // this question's location is being fetched
  gpsLocating: {
    type: Boolean,
    default: false,
  },
  // the grid this question sits under, from parentGrid (#140)
  parentQuestion: {
    type: Object,
    default: null,
  },
});

const emit = defineEmits(["update:modelValue", "capture-gps", "answered", "next"]);
const { __, getQuestionLabel, getDescription, getOptionLabel } = useTranslation();

const cardRef = ref(null);
const onCardEscape = useCardEscape(cardRef);
const isFocused = ref(false);
const isInputFocused = ref(false);
const showConfigModal = ref(false);

const localMode = ref(null);
// frappe-ui Buttons; each sets its rootRef, the button element, only after the ref callback runs, so read it at use
const optionButtonRefs = ref([]);
const optionButton = (index) => optionButtonRefs.value[index]?.rootRef;
const gridSearchQuery = ref("");
const searchInputRef = ref(null);

// Focuses the quick search box, with the caret after what is typed. frappe-ui TextInput exposes its
// input element as `el`; the component itself has no focus(). Returns whether there was a box to focus.
function focusSearch() {
  const input = searchInputRef.value?.el;
  if (!input) return false;
  input.focus({ preventScroll: true });
  input.setSelectionRange(input.value.length, input.value.length);
  return true;
}

function onClearSearch() {
  gridSearchQuery.value = "";
  nextTick(focusSearch);
}

const isCompleted = computed(() => {
  const val = props.modelValue;
  if (val === undefined || val === null) return false;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === "object") return Object.keys(val).length > 0;
  return String(val).trim() !== "";
});

let touchTimer = null;
let touchStartX = 0;
let touchStartY = 0;

const revealInPage = useRevealInPage();

function onCardClick() {
  if (!isFocused.value && cardRef.value) {
    revealInPage(cardRef.value, "start");
  }
}

function onFocusIn(e) {
  const fromOutside = !cardRef.value?.contains(e.relatedTarget);
  isFocused.value = true;
  const tag = e?.target?.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea" || e?.target?.isContentEditable) {
    isInputFocused.value = true;
  }

  if (fromOutside) {
    revealInPage(cardRef.value, "start");
  } else {
    revealInPage(e.target);
  }
}

function onFocusOut(e) {
  const currentTag = e?.target?.tagName?.toLowerCase();
  if (currentTag === "input" || currentTag === "textarea" || e?.target?.isContentEditable) {
    isInputFocused.value = false;
  }
  if (!cardRef.value?.contains(e.relatedTarget)) {
    isFocused.value = false;
    isInputFocused.value = false;
    gridSearchQuery.value = "";
  }
}

function focusCard() {
  cardRef.value?.focus();
}

function onTouchStart(e) {
  if (e.touches && e.touches.length === 1) {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }
  touchTimer = setTimeout(() => openConfigModal(), 600);
}

function onTouchMove(e) {
  if (!e.touches || e.touches.length !== 1) return;
  const dx = Math.abs(e.touches[0].clientX - touchStartX);
  const dy = Math.abs(e.touches[0].clientY - touchStartY);
  if (dx > 10 || dy > 10) {
    if (touchTimer) clearTimeout(touchTimer);
  }
}

function onTouchEnd() {
  if (touchTimer) clearTimeout(touchTimer);
}

function onTouchCancel() {
  if (touchTimer) clearTimeout(touchTimer);
}

function openConfigModal() {
  if (typeof navigator !== "undefined" && navigator.vibrate) {
    navigator.vibrate(50);
  }
  showConfigModal.value = true;
}

function onCardKeydown(e) {
  const tag = (e.target?.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea") return;
  if (document.activeElement === cardRef.value && (e.key === "c" || e.key === "C")) {
    e.preventDefault();
    openConfigModal();
    return;
  }
  if (isChoiceControl.value && searchInputRef.value && handleTypeaheadSearch(e)) {
    return;
  }
}

const inputTypeLabel = computed(() => {
  if (isSwitchControl.value) return __("Yes / No");
  if (isRangeControl.value) return __("Slider");
  if (isRatingControl.value) return __("Rating");
  if (isCurrencyControl.value) return __("Currency");
  if (isYearControl.value) return __("Year");
  if (isLocationControl.value) return __("GPS");
  if (isChoiceControl.value) return isMultiSelect.value ? __("Multi-select") : __("Select");
  if (isPhoneControl.value) return __("Phone");
  if (isDateControl.value) return __("Date");
  if (isTimeControl.value) return __("Time");
  if (isNumberControl.value) return __("Number");
  return __("Text");
});

function formatFieldType() {
  return inputTypeLabel.value;
}

const validationRuleSummary = computed(() => {
  const r = props.question.validation_rules;
  if (!r) return null;
  if (r.min !== undefined && r.max !== undefined) return `Min: ${r.min}, Max: ${r.max}`;
  if (r.min !== undefined) return `Min: ${r.min}`;
  if (r.max !== undefined) return `Max: ${r.max}`;
  return null;
});

const dependencySummary = computed(() => {
  const logic = props.question.conditional_logic;
  if (!logic) return null;
  if (typeof logic === "object") {
    return logic.depends_on || logic.field || logic.parent || __("Conditional Rule");
  }
  return String(logic);
});

const isUserToggleAllowed = computed(() => {
  const variant = (props.question.control_variant || "Auto").toLowerCase();
  return Boolean(props.question.allow_user_toggle || variant === "auto");
});

const questionLabel = computed(() => getQuestionLabel(props.question));

const parsedQuestionMeta = computed(() => splitQuestionNumber(questionLabel.value));

const questionDescription = computed(() => getDescription(props.question));

// Yes/No is two choices in the grid, not a switch: a switch has no way to say "not answered yet"
const isSwitchControl = computed(() => {
  const variant = (props.question.control_variant || "").toLowerCase();
  const type = (props.question.field_type || "").toLowerCase();
  return variant === "switch" || type === "check" || (type === "select" && isYesNoOptions.value);
});

const isYesNoOptions = computed(() => {
  const opts = props.question.options || [];
  if (opts.length !== 2) return false;
  const lower = opts.map((o) => String(o).toLowerCase());
  return lower.includes("yes") && lower.includes("no");
});

const isRatingControl = computed(() => {
  if (isSwitchControl.value) return false;
  const variant = (props.question.control_variant || "").toLowerCase();
  const type = (props.question.field_type || "").toLowerCase();
  return variant === "rating" || type.startsWith("rating");
});

const isRangeControl = computed(() => {
  if (isSwitchControl.value) return false;
  const variant = (props.question.control_variant || "").toLowerCase();
  const type = (props.question.field_type || "").toLowerCase();
  const code = (props.question.question_code || "").toLowerCase();
  return variant === "range" || variant === "slider" || type.includes("range") || code === "years_of_shg_membership";
});

const rangeMin = computed(() => {
  const q = props.question;
  if (q.validation_rules && q.validation_rules.min !== undefined) return Number(q.validation_rules.min);
  return 0;
});

const rangeMax = computed(() => {
  const q = props.question;
  if (q.validation_rules && q.validation_rules.max !== undefined) return Number(q.validation_rules.max);
  if (Array.isArray(q.options) && q.options.length > 0) {
    const nums = q.options.map(Number).filter((n) => !isNaN(n));
    if (nums.length > 0) return Math.max(...nums);
  }
  return 7;
});

const rangeStep = computed(() => {
  const q = props.question;
  if (q.validation_rules && q.validation_rules.step !== undefined) return Number(q.validation_rules.step);
  return 1;
});

// a question's unit is set in its validation rules, as min, max and step are; older questions
// without one fall back to the label
const rangeUnit = computed(() => {
  const unit = props.question.validation_rules?.unit;
  if (typeof unit === "string" && unit.trim()) return unit.trim();
  const label = (props.question.label_en || "").toLowerCase();
  if (label.includes("year")) return "Years";
  if (label.includes("month")) return "Months";
  return "";
});

const isCurrencyControl = computed(() => {
  if (isSwitchControl.value) return false;
  const variant = (props.question.control_variant || "").toLowerCase();
  const type = (props.question.field_type || "").toLowerCase();
  const label = (props.question.label_en || "").toLowerCase();
  const code = (props.question.question_code || "").toLowerCase();
  if (label.includes("year") || code.includes("year") || label.includes("age") || code.includes("age") || label.includes("role") || code.includes("role")) {
    return false;
  }
  if (variant === "currency" || type === "currency" || type === "currency (inr)") return true;
  return /\b(rupees?|inr|rs\.?)\b/i.test(label) || label.includes("₹");
});

const localRangeFormat = ref(null);

const rangeFormat = computed(() => {
  if (localRangeFormat.value) return localRangeFormat.value;
  const qId = props.question.question_code || props.question.name;
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem(`omniquery_range_format_${qId}`);
    if (saved) return saved;
  }
  const variant = (props.question.control_variant || "Auto").toLowerCase();
  if (variant === "slider" || variant === "range") return "slider";
  if (variant === "buttons" || variant === "radio" || variant === "grid") return "buttons";
  return "buttons";
});

function setRangeFormat(fmt) {
  localRangeFormat.value = fmt;
  const qId = props.question.question_code || props.question.name;
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(`omniquery_range_format_${qId}`, fmt);
  }
}

// the choice grid's required state, help text and validation error (#19)
const choiceGroupAttrs = computed(() => {
  const code = props.question.question_code;
  return choiceGroupState({
    multi: isMultiSelect.value,
    required: props.question.is_mandatory,
    requiredId: `q_req_${code}`,
    descriptionId: questionDescription.value ? `q_desc_${code}` : undefined,
    errorId: props.errorMessage ? `q_err_${code}` : undefined,
  });
});

const isMultiSelect = computed(() => {
  const category = (props.question.field_category || "").toLowerCase();
  const label = (props.question.label_en || props.question.label || "").toLowerCase();
  const type = (props.question.field_type || "").toLowerCase();
  const variant = (props.question.control_variant || "").toLowerCase();
  return (
    category.includes("multi") ||
    label.includes("multi-select") ||
    label.includes("multiselect") ||
    type.includes("multi") ||
    type.includes("checkbox") ||
    variant.includes("multi") ||
    variant.includes("checkbox")
  );
});

const isChoiceControl = computed(() => {
  if (isSwitchControl.value) return true;
  if (isRatingControl.value || isRangeControl.value || isCurrencyControl.value || isYearControl.value) {
    return false;
  }
  const type = props.question.field_type || "";
  return type === "Select" || hasOptions(props.question.options);
});

// a dependent question (Block under District) offers only the parent answer's choices (#24)
const normalizedOptions = computed(() => {
  if (isSwitchControl.value && !hasOptions(props.question.options)) {
    return [
      { value: true, label: __("Yes") },
      { value: false, label: __("No") },
    ];
  }
  return choiceOptions(props.question, props.parentValue).map((opt) => ({ value: opt.value, label: getOptionLabel(opt) }));
});

// a dependent question with nothing to offer says which question to answer first
const choicesWait = computed(() =>
  choicesWaitMessage({ __, getQuestionLabel, getOptionLabel }, props.question, props.parentValue, props.dependsOn)
);

const displayedGridOptions = computed(() => {
  if (!gridSearchQuery.value) return normalizedOptions.value;
  const q = gridSearchQuery.value.toLowerCase().trim();
  return normalizedOptions.value.filter((opt) => opt.label.toLowerCase().includes(q));
});

const effectiveMode = computed(() => {
  if (isSwitchControl.value) return "grid";
  if (localMode.value) return localMode.value;
  const qId = props.question.question_code || props.question.name;
  if (typeof localStorage !== "undefined") {
    const saved = localStorage.getItem(`omniquery_mode_${qId}`);
    if (saved) return saved;
  }
  const variant = (props.question.control_variant || "Auto").toLowerCase();
  if (variant === "combobox" || variant === "dropdown") return "combobox";
  if (variant === "radio" || variant === "buttons" || variant === "grid" || variant === "chips") return "grid";
  return normalizedOptions.value.length > 25 ? "combobox" : "grid";
});

const templateDefaultMode = computed(() => {
  const variant = (props.question.control_variant || "Auto").toLowerCase();
  const type = (props.question.field_type || "").toLowerCase();
  if (variant === "combobox" || variant === "dropdown" || type.includes("dropdown")) return "combobox";
  if (variant === "radio" || variant === "buttons" || variant === "grid" || variant === "chips" || type.includes("radio")) return "grid";
  return normalizedOptions.value.length > 25 ? "combobox" : "grid";
});

const templateDefaultModeLabel = computed(() => {
  const mode = templateDefaultMode.value === "combobox" ? __("Dropdown") : __("Button Grid");
  const variant = props.question.control_variant || "";
  const type = props.question.field_type || "";
  const source = variant || (type.includes("Dropdown") ? "Dropdown" : type.includes("Radio") ? "Radio" : "Auto");
  return `${mode} (${source})`;
});

function setDisplayMode(mode) {
  localMode.value = mode;
  const qId = props.question.question_code || props.question.name;
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(`omniquery_mode_${qId}`, mode);
  }
}

function isOptionSelected(val) {
  if (isMultiSelect.value) {
    return Array.isArray(props.modelValue) && props.modelValue.includes(val);
  }
  // a draft from when this was a switch holds true/false where the question's own choices are Yes/No
  if (isSwitchControl.value && typeof props.modelValue === "boolean" && typeof val === "string") {
    return val.trim().toLowerCase() === (props.modelValue ? "yes" : "no");
  }
  return props.modelValue === val;
}

const activeOptionIndex = ref(0);

watch(
  () => [props.question?.question_code, displayedGridOptions.value.length],
  ([code], [prevCode] = []) => {
    optionButtonRefs.value = [];
    // only a new question clears the search; the search itself changes how many options show
    if (code !== prevCode) gridSearchQuery.value = "";
    const firstSelected = displayedGridOptions.value.findIndex((opt) => isOptionSelected(opt.value));
    activeOptionIndex.value = firstSelected >= 0 ? firstSelected : 0;
  },
  { immediate: true }
);

function getOptionTabindex(index) {
  // Strict W3C roving tabindex for BOTH single-select and multi-select:
  // Exactly ONE tab stop for the entire option group!
  if (activeOptionIndex.value >= displayedGridOptions.value.length) {
    activeOptionIndex.value = 0;
  }
  return index === activeOptionIndex.value ? 0 : -1;
}

function onOptionClick(val) {
  const clickedIdx = displayedGridOptions.value.findIndex((opt) => opt.value === val);
  if (clickedIdx !== -1) {
    activeOptionIndex.value = clickedIdx;
  }
  if (isMultiSelect.value) {
    const list = Array.isArray(props.modelValue) ? [...props.modelValue] : (props.modelValue ? [props.modelValue] : []);
    const idx = list.indexOf(val);
    if (idx > -1) list.splice(idx, 1);
    else list.push(val);
    emit("update:modelValue", list);
  } else {
    emit("update:modelValue", val);
    gridSearchQuery.value = "";
    emit("answered", { code: props.question.question_code, value: val });
  }
}

function onControlInput(val) {
  emit("update:modelValue", val);
}

function onComboboxUpdate(val) {
  emit("update:modelValue", val);
  if (!isMultiSelect.value && val) {
    emit("answered", { code: props.question.question_code, value: val });
  }
}

function onInputEnter(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  emit("next");
}

function onOptionEnter(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  gridSearchQuery.value = "";
  emit("next");
}

function focusFirstOption() {
  optionButton(0)?.focus({ preventScroll: true });
}

function onSearchInputEsc() {
  if (gridSearchQuery.value) {
    gridSearchQuery.value = "";
  } else {
    focusCard();
  }
}

function onSearchInputEnter() {
  if (displayedGridOptions.value.length === 1) {
    onOptionClick(displayedGridOptions.value[0].value);
    gridSearchQuery.value = "";
    emit("next");
  } else if (displayedGridOptions.value.length > 0) {
    focusFirstOption();
  } else {
    gridSearchQuery.value = "";
    emit("next");
  }
}

function onOptionSpace(val) {
  if (isMultiSelect.value) {
    const list = Array.isArray(props.modelValue) ? [...props.modelValue] : (props.modelValue ? [props.modelValue] : []);
    const idx = list.indexOf(val);
    if (idx > -1) list.splice(idx, 1);
    else list.push(val);
    emit("update:modelValue", list);
  } else {
    emit("update:modelValue", val);
  }
}

function handleOptionArrowNav(e, curIdx) {
  const len = displayedGridOptions.value.length;
  if (len === 0) return;

  // When on the first option, ArrowUp smoothly transitions back up to the quick search input
  if (e.key === "ArrowUp" && curIdx === 0 && searchInputRef.value) {
    e.preventDefault();
    e.stopPropagation();
    focusSearch();
    return;
  }

  let nextIdx = curIdx;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    nextIdx = (curIdx + 1) % len;
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    nextIdx = (curIdx - 1 + len) % len;
  }
  activeOptionIndex.value = nextIdx;
  const targetBtn = optionButton(nextIdx);
  if (targetBtn) {
    targetBtn.focus({ preventScroll: true });
    revealInPage(targetBtn);
    if (!isMultiSelect.value) {
      emit("update:modelValue", displayedGridOptions.value[nextIdx].value);
    }
  }
}

function handleTypeaheadSearch(e) {
  if (!searchInputRef.value && normalizedOptions.value.length <= 7) {
    return false;
  }

  // Backspace key on option button or grid: deletes last search character and refocuses input
  if (e.key === "Backspace") {
    if (gridSearchQuery.value && gridSearchQuery.value.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      gridSearchQuery.value = gridSearchQuery.value.slice(0, -1);
      nextTick(focusSearch);
      return true;
    }
    return false;
  }

  // Ignore navigation, action, and modifier keys
  if (
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.key === "Tab" ||
    e.key === "Enter" ||
    e.key === "Escape" ||
    e.key === " "
  ) {
    return false;
  }

  // Single printable characters (letters, numbers, symbols): append to search query and refocus input at end
  if (e.key.length === 1) {
    e.preventDefault();
    e.stopPropagation();
    // Into the box before the options narrow: the browser blurs a focused option as it is filtered
    // out, and focus leaving the card clears the search
    focusSearch();
    gridSearchQuery.value += e.key;
    nextTick(focusSearch);
    return true;
  }

  return false;
}

function onOptionKeydown(e, index) {
  if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    e.stopPropagation();
    handleOptionArrowNav(e, index);
    return;
  }

  if (handleTypeaheadSearch(e)) {
    return;
  }
}

function onGridKeydown(e) {
  if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) {
    e.preventDefault();
    e.stopPropagation();
    let curIdx = optionButtonRefs.value.findIndex((btn) => btn?.rootRef === document.activeElement);
    if (curIdx === -1) {
      curIdx = displayedGridOptions.value.findIndex((opt) => isOptionSelected(opt.value));
    }
    if (curIdx === -1) curIdx = 0;
    handleOptionArrowNav(e, curIdx);
    return;
  }

  if (handleTypeaheadSearch(e)) {
    return;
  }

  // Only use 1-9 numeric jump shortcuts when quick search is NOT present
  if (normalizedOptions.value.length <= 7) {
    const num = parseInt(e.key, 10);
    if (!isNaN(num) && num >= 1 && num <= displayedGridOptions.value.length && num <= 9) {
      e.preventDefault();
      e.stopPropagation();
      const targetIdx = num - 1;
      optionButton(targetIdx)?.focus({ preventScroll: true });
      onOptionClick(displayedGridOptions.value[targetIdx].value);
    }
  }
}

function onGlobalChoiceMode(e) {
  if (e && e.detail) {
    localMode.value = e.detail;
  }
}

const isYearControl = computed(() => {
  const variant = props.question.control_variant || "";
  return variant === "Year" || props.question.temporal_granularity === "Year";
});

const yearOptions = computed(() => {
  const current = new Date().getFullYear();
  return [current, current - 1, current - 2, current - 3, current - 4];
});

const isLocationControl = computed(() => isLocationQuestion(props.question));
const hasFix = computed(() => isFix(props.modelValue));
const locationLabel = computed(() => {
  if (props.gpsLocating) return __("Capturing GPS...");
  return hasFix.value || props.gpsAlert ? __("Retry GPS") : __("Capture GPS");
});

// a typed number; a Currency (INR) question lands here when its label reads as a year or an age
// (isCurrencyControl). Keep in step with NUMBER_FIELD_TYPES in omniquery/services/answer_comparisons.py.
const NUMBER_TYPES = ["Integer", "Decimal", "Currency (INR)", "Int", "Float", "Number"];
const WHOLE_NUMBER_TYPES = ["Integer", "Int"];
const isNumberControl = computed(() => NUMBER_TYPES.includes(props.question.field_type));
const isWholeNumberControl = computed(() => WHOLE_NUMBER_TYPES.includes(props.question.field_type));

const isDateControl = computed(() => {
  const type = (props.question.field_type || "").toLowerCase();
  return type.includes("date");
});

const isTimeControl = computed(() => props.question.field_type === "Time");
const isLongTextControl = computed(() => props.question.field_type === "Long Text");
const isPhoneControl = computed(() => isPhoneQuestion(props.question));

// what the control in this card asks for, in the order the template picks the control (#23)
const answerAction = computed(() => {
  if (isRangeControl.value || isRatingControl.value) return "choose";
  if (isCurrencyControl.value) return "enter";
  if (isChoiceControl.value || isYearControl.value) return "choose";
  if (isLocationControl.value) return "location";
  if (isNumberControl.value) return "enter";
  if (isDateControl.value || isTimeControl.value) return "choose";
  return isPhoneControl.value ? "phone" : "enter";
});

// a required question left empty says what to do: "Choose District", "Enter Entrepreneur Name"
const shownError = computed(() => errorText(__, props.errorMessage, answerAction.value, parsedQuestionMeta.value.text));

// one state at a time (#23): an error wins over Answered, so a wrong phone number is not "Answered"
const cardStatus = computed(() => {
  if (props.notApplicable) return "not-applicable";
  if (props.errorMessage) return "invalid";
  return isCompleted.value ? "answered" : "empty";
});

onMounted(() => {
  window.addEventListener("omniquery:choicemode", onGlobalChoiceMode);
});

onUnmounted(() => {
  if (showConfigModal.value && typeof document !== "undefined") {
    document.body.style.overflow = "";
  }
  window.removeEventListener("omniquery:choicemode", onGlobalChoiceMode);
});

function focusPrimaryInput() {
  nextTick(() => {
    if (!cardRef.value) return;
    // 0. Quick search bar at top of options
    if (focusSearch()) return;
    // 1. Standard text / number / date input or textarea (exclude quick search inputs)
    const input = cardRef.value.querySelector("input:not([type=hidden]):not([disabled]):not([data-search-input]), textarea:not([disabled])");
    if (input) {
      input.focus({ preventScroll: true });
      return;
    }
    // 2. Combobox trigger button: [role="combobox"] (Multi-select or single-select combobox dropdown)
    const comboboxBtn = cardRef.value.querySelector("button[role=combobox]:not([disabled])");
    if (comboboxBtn) {
      comboboxBtn.focus({ preventScroll: true });
      return;
    }
    // 3. Option buttons grid: focus selected option button or first option button
    const checkedOptionBtn = cardRef.value.querySelector("button[role=radio][aria-checked=true], button[role=checkbox][aria-checked=true]");
    if (checkedOptionBtn) {
      checkedOptionBtn.focus({ preventScroll: true });
      return;
    }
    const firstOptionBtn = cardRef.value.querySelector("button[role=radio], button[role=checkbox]");
    if (firstOptionBtn) {
      firstOptionBtn.focus({ preventScroll: true });
      return;
    }
    // 4. Any interactive button inside control area
    const anyBtn = cardRef.value.querySelector("button:not([disabled])");
    if (anyBtn) {
      anyBtn.focus({ preventScroll: true });
      return;
    }
    cardRef.value.focus({ preventScroll: true });
  });
}

defineExpose({
  focus: focusPrimaryInput,
});
</script>
